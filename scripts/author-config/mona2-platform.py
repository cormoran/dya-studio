"""Map the existing SPIM0 PMW3610 model to moNa2_r in a disposable CI checkout."""

from pathlib import Path


def adapt(template: str) -> str:
    # boards/shields/mona2/mona2_r.overlay uses GPIO0 for both CS and IRQ.
    # The LATCH-aware port must move with the interrupt input.
    for old, new in (
        ("MotionPin -> gpio1@14", "MotionPin -> gpio0@2"),
        ("15 -> trackball@0", "9 -> trackball@0"),
        ("gpio0: GPIOPort.NRF52840_GPIO @ sysbus 0x50000500",
         "gpio1: GPIOPort.NRF52840_GPIO @ sysbus 0x50000800"),
        ("gpio1: GPIOPort.NRF52840_GPIO_WithLatch @ sysbus 0x50000800",
         "gpio0: GPIOPort.NRF52840_GPIO_WithLatch @ sysbus 0x50000500"),
    ):
        if template.count(old) != 1:
            raise ValueError(f"Unexpected platform definition for {old}")
        template = template.replace(old, new)
    return template


if __name__ == "__main__":
    path = Path("platforms/xiao_nrf52840_usb_pmw3610.repl")
    path.write_text(adapt(path.read_text()))
