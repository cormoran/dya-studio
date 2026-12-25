#!/usr/bin/env python3
"""Operator-owned HTTPS CONNECT proxy for the dedicated Codex review LXC."""
import ipaddress
import select
import socket
import socketserver

LISTEN = ("10.221.77.1", 3129)
# Codex ChatGPT device authentication and first-party inference only.
HOSTS = frozenset(("auth.openai.com", "setup.auth.openai.com", "chatgpt.com"))
MAX_HEADER = 4096
MAX_CONNECTIONS = 16


def tls_sni(record):
    """Return a single cleartext ClientHello SNI; fail closed on other traffic."""
    if len(record) < 9 or record[0] != 22 or record[5] != 1:
        return None
    if int.from_bytes(record[3:5], "big") != len(record) - 5:
        return None
    hello_len = int.from_bytes(record[6:9], "big")
    if hello_len + 9 != len(record):
        return None
    body = memoryview(record)[9:]
    try:
        offset = 34  # version and random
        offset += 1 + body[offset]  # session id
        offset += 2 + int.from_bytes(body[offset:offset + 2], "big")  # ciphers
        offset += 1 + body[offset]  # compression
        end = offset + 2 + int.from_bytes(body[offset:offset + 2], "big")
        offset += 2
        if end != len(body):
            return None
        while offset + 4 <= end:
            kind = int.from_bytes(body[offset:offset + 2], "big")
            size = int.from_bytes(body[offset + 2:offset + 4], "big")
            offset += 4
            if kind == 0:
                names = body[offset:offset + size]
                if len(names) < 5 or int.from_bytes(names[:2], "big") != len(names) - 2:
                    return None
                if names[2] != 0 or int.from_bytes(names[3:5], "big") != len(names) - 5:
                    return None
                return bytes(names[5:]).decode("ascii")
            offset += size
    except (IndexError, UnicodeError, ValueError):
        return None
    return None


class Server(socketserver.ThreadingMixIn, socketserver.TCPServer):
    allow_reuse_address = True
    daemon_threads = True
    request_queue_size = MAX_CONNECTIONS

    def __init__(self, address, handler):
        super().__init__(address, handler)
        import threading
        self.slots = threading.BoundedSemaphore(MAX_CONNECTIONS)


class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        if not self.server.slots.acquire(blocking=False):
            return
        try:
            self._handle()
        finally:
            self.server.slots.release()

    def _handle(self):
        client = self.request
        client.settimeout(10)
        data = bytearray()
        while b"\r\n\r\n" not in data and len(data) <= MAX_HEADER:
            part = client.recv(1024)
            if not part:
                return
            data.extend(part)
        if len(data) > MAX_HEADER or b"\r\n\r\n" not in data:
            return
        header, remainder = bytes(data).split(b"\r\n\r\n", 1)
        lines = header.split(b"\r\n")
        try:
            method, authority, version = lines[0].decode("ascii").split(" ")
            host, port = authority.rsplit(":", 1)
        except (UnicodeError, ValueError):
            return
        if (method != "CONNECT" or version != "HTTP/1.1" or port != "443"
                or host != host.lower() or host not in HOSTS or remainder):
            client.sendall(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
            return
        # Do not accept proxy chaining, arbitrary headers, or HTTP payloads.
        if any(not line or len(line) > 1024 for line in lines[1:]):
            return
        try:
            addresses = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            for family, kind, proto, _, sockaddr in addresses:
                if not ipaddress.ip_address(sockaddr[0]).is_global:
                    continue
                upstream = socket.socket(family, kind, proto)
                try:
                    upstream.settimeout(5)
                    upstream.connect(sockaddr)
                    break
                except OSError:
                    upstream.close()
            else:
                raise OSError("no public address available")
        except OSError:
            client.sendall(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n")
            return
        with upstream:
            client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n")
            first = bytearray()
            while len(first) < 5:
                part = client.recv(5 - len(first))
                if not part:
                    return
                first.extend(part)
            if first[0] != 22:
                return
            length = int.from_bytes(first[3:5], "big")
            if not 9 <= length <= 16384:
                return
            record = bytearray(first)
            while len(record) < length + 5:
                part = client.recv(length + 5 - len(record))
                if not part:
                    return
                record.extend(part)
            if tls_sni(record) != host:
                return
            upstream.sendall(record)
            client.settimeout(None)
            upstream.settimeout(None)
            while True:
                readable, _, _ = select.select([client, upstream], [], [], 300)
                if not readable:
                    return
                for source in readable:
                    chunk = source.recv(65536)
                    if not chunk:
                        return
                    (upstream if source is client else client).sendall(chunk)


if __name__ == "__main__":
    with Server(LISTEN, Handler) as server:
        server.serve_forever(poll_interval=0.5)
