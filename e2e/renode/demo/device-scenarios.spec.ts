import { expect, test } from "@playwright/test";
import { connect, step, connectButton, demoName } from "./spec-steps";

test("Demo session · reconnect after reload and clear on disconnect", async ({
  page,
}) => {
  await connect(page);
  const device = page.getByText(demoName, { exact: true });
  const disconnect = page.getByRole("button", {
    name: "Disconnect",
    exact: true,
  });
  await step("SESSION-003", "Store the Demo connection method", async () => {
    await expect
      .poll(() =>
        page.evaluate(() =>
          sessionStorage.getItem("dya-studio:connection-method"),
        ),
      )
      .toBe("demo");
  });
  await step("SESSION-004", "Reconnect on browser reload", async () => {
    await page.reload();
    await expect(device).toBeVisible();
    await expect(disconnect).toBeVisible();
  });
  await step("SESSION-007", "Disconnect and reload to the splash", async () => {
    await disconnect.click();
    await expect(connectButton(page)).toBeVisible();
    expect(
      await page.evaluate(() =>
        sessionStorage.getItem("dya-studio:connection-method"),
      ),
    ).toBeNull();
    await page.reload();
    await expect(connectButton(page)).toBeVisible();
    await expect(device).toBeHidden();
  });
});

test("Settings · change, reload and restore the idle timeout", async ({
  page,
}) => {
  await connect(page);
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const idle = page.getByRole("button", { name: /^Idle Timeout / });
  const sleep = page.getByRole("button", { name: /^Sleep Timeout / });
  const options = page.getByRole("group", { name: "Idle Timeout options" });
  const preset = (name: string) =>
    options.getByRole("button", { name, exact: true });
  const saved = page.getByText("Saved", { exact: true });
  let initialIdle = "";
  let initialSleep = "";
  let changedIdle = "";
  await step(
    "SET-002",
    "Select a different idle timeout with the keyboard",
    async () => {
      await expect(idle).toBeVisible();
      initialSleep = (await sleep.innerText()).trim().replace(/\s+/g, " ");
      await idle.focus();
      await idle.press("Enter");
      await expect(options).toBeVisible();
      await expect(idle).toHaveAttribute("aria-expanded", "true");
      await expect(preset("Never")).toBeFocused();
      const selected = options.getByRole("button", { pressed: true });
      await expect(selected).toHaveCount(1);
      initialIdle = (await selected.innerText()).trim();
      changedIdle = initialIdle === "Never" ? "1 minute" : "Never";
      await preset(changedIdle).focus();
      await preset(changedIdle).press("Enter");
      await expect(options).toBeHidden();
      await expect(idle).toBeFocused();
    },
  );
  await step(
    "SET-003",
    "Confirm the write and preserve the sleep timeout",
    async () => {
      await expect(saved).toBeVisible();
      await expect(idle).toHaveAccessibleName("Idle Timeout " + changedIdle);
      await expect(sleep).toHaveAccessibleName(initialSleep);
    },
  );
  await step(
    "SET-001",
    "Reload settings in the same Demo session",
    async () => {
      const reload = page.getByRole("button", { name: "Reload", exact: true });
      await reload.click();
      await expect(reload).toBeEnabled();
      await expect(idle).toHaveAccessibleName("Idle Timeout " + changedIdle);
      await expect(sleep).toHaveAccessibleName(initialSleep);
    },
  );
  await step("SET-003", "Restore the original idle timeout", async () => {
    await expect(saved).toBeHidden();
    await idle.click();
    await preset(initialIdle).click();
    await expect(saved).toBeVisible();
    await expect(idle).toHaveAccessibleName("Idle Timeout " + initialIdle);
    await expect(sleep).toHaveAccessibleName(initialSleep);
  });
});

test("Connection · cancel, confirm and restore output priority", async ({
  page,
}) => {
  await connect(page);
  await page.getByRole("tab", { name: "Connection", exact: true }).click();
  const priority = page.getByRole("group", { name: "Output Priority" });
  const usb = priority.getByRole("button", { name: "USB", exact: true });
  const ble = priority.getByRole("button", { name: "BLE", exact: true });
  const warning = page.getByRole("heading", {
    name: "Change Output Priority?",
    exact: true,
  });
  const refresh = page.getByRole("button", {
    name: "Refresh profiles",
    exact: true,
  });
  await expect(priority.getByRole("button", { pressed: true })).toHaveCount(1);
  const initial =
    (await usb.getAttribute("aria-pressed")) === "true" ? usb : ble;
  const alternate = initial === usb ? ble : usb;
  await step("CONN-002", "Cancel the output priority warning", async () => {
    await alternate.click();
    await expect(warning).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(warning).toBeHidden();
    await expect(initial).toHaveAttribute("aria-pressed", "true");
    await expect(alternate).toHaveAttribute("aria-pressed", "false");
  });
  await step(
    "CONN-002",
    "Confirm the alternate priority and read it back",
    async () => {
      await alternate.click();
      await expect(warning).toBeVisible();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await expect(warning).toBeHidden();
      await expect(alternate).toHaveAttribute("aria-pressed", "true");
      await expect(initial).toHaveAttribute("aria-pressed", "false");
    },
  );
  await step(
    "CONN-001",
    "Refresh profiles and keep the chosen priority",
    async () => {
      await refresh.click();
      await expect(refresh).toBeEnabled();
      await expect(alternate).toHaveAttribute("aria-pressed", "true");
    },
  );
  await step("CONN-002", "Restore the original priority", async () => {
    await initial.click();
    await expect(warning).toBeVisible();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(warning).toBeHidden();
    await expect(initial).toHaveAttribute("aria-pressed", "true");
    await expect(alternate).toHaveAttribute("aria-pressed", "false");
  });
});

test("Trackball · scroll the input test area and close it", async ({
  page,
}) => {
  await connect(page);
  await page.getByRole("tab", { name: "Trackball", exact: true }).click();
  const toggle = page.getByRole("switch", { name: "Input test", exact: true });
  const panel = page.getByRole("region", { name: "Input test", exact: true });
  const area = panel.getByRole("region", { name: "Finite input test area" });
  const offset = () =>
    area.evaluate((node) => [node.scrollLeft, node.scrollTop]);

  await step("TRACK-018", "Open the floating input test", async () => {
    await expect(toggle).not.toBeChecked();
    await expect(panel).toBeHidden();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(area).toBeVisible();
  });
  await step(
    "TRACK-013",
    "Scroll both axes, limit one axis and center",
    async () => {
      const center = panel.getByRole("button", { name: "Center", exact: true });
      await center.click();
      const [centerX, centerY] = await offset();
      expect(centerX).toBeGreaterThan(0);
      expect(centerY).toBeGreaterThan(0);
      await area.hover();
      await page.mouse.wheel(110, 130);
      await expect
        .poll(async () => (await offset())[0])
        .toBeGreaterThan(centerX);
      await expect
        .poll(async () => (await offset())[1])
        .toBeGreaterThan(centerY);

      const horizontal = panel.getByRole("checkbox", {
        name: "Horizontal scroll",
      });
      await horizontal.uncheck();
      const [fixedX, priorY] = await offset();
      await area.hover();
      await page.mouse.wheel(110, 130);
      await expect
        .poll(async () => (await offset())[1])
        .toBeGreaterThan(priorY);
      expect((await offset())[0]).toBe(fixedX);
      await horizontal.check();
      await center.click();
      await expect.poll(offset).toEqual([centerX, centerY]);
    },
  );
  await step(
    "TRACK-018",
    "Close from the window and reset its switch",
    async () => {
      await panel.getByRole("button", { name: "Close input test" }).click();
      await expect(panel).toBeHidden();
      await expect(toggle).not.toBeChecked();
    },
  );
});
