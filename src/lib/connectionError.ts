/** Map transport wording at the presentation boundary; retain the raw error for diagnostics. */
export function connectionErrorMessage(error: string): string {
  if (/^WebUSB requestDevice: NotFoundError/.test(error)) {
    return "No USB device was selected. If the keyboard was missing, check the USB cable and USB permissions, then try again.";
  }
  if (
    /^WebUSB (open:|claimInterface\()/.test(error) ||
    /failed to (?:open (?:the )?(?:serial port|webusb device)|claim the CDC interface)|port.*already open|device.*in use/i.test(
      error,
    )
  ) {
    return "Could not open the keyboard connection.\nAnother DYA Studio tab or app may be using it.\nDisconnect or close that tab or app, then try again.\nIf it still fails, check the device permissions and reconnect the USB cable.";
  }
  if (error.includes("Zephyr boot log without Studio frame")) {
    return "The keyboard sent a Zephyr boot log but no Studio response.\nCheck that the firmware enables ZMK Studio over USB, then reconnect.";
  }
  if (/connection timed out/i.test(error)) {
    return "The keyboard did not respond in time.\nCheck the connection and that ZMK Studio is enabled on the keyboard, then try again.";
  }
  return "Could not connect to the keyboard.\nCheck the connection and browser permissions, then try again.\nSee error details for more information.";
}
