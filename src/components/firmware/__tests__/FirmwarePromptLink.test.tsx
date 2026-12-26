import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConnectionContext } from "../../../contexts/DeviceConnectionContext";
import { buildFirmwarePrompt } from "../../../lib/firmwarePrompt";
import { FirmwarePromptLink } from "../FirmwarePromptLink";

function renderLink(
  deviceName: string,
  connectionMethod: "serial" | "demo" = "serial",
) {
  const user = userEvent.setup();
  render(
    <ConnectionContext.Provider
      value={{
        isConnected: true,
        deviceName,
        connectionMethod,
        onConnect: jest.fn(),
        onDisconnect: jest.fn(),
        isLoading: false,
        error: null,
        isReconnecting: false,
        onCancelReconnect: jest.fn(),
      }}
    >
      <FirmwarePromptLink />
    </ConnectionContext.Provider>,
  );
  const trigger = screen.getByRole("button", {
    name: "Build compatible firmware",
  });
  return { user, trigger };
}

it("copies the prompt with the edited repository and selected features, then resets on reopen", async () => {
  const { user, trigger } = renderLink("  DYA-Dash V3 ");
  await user.click(trigger);
  const dialog = within(screen.getByRole("dialog"));
  const repository = dialog.getByLabelText("Current zmk-config repository");
  const preview = dialog.getByLabelText<HTMLTextAreaElement>("Firmware prompt");
  expect(repository).toHaveValue(
    "https://github.com/cormoran/zmk-keyboard-dya-dash",
  );
  expect(preview.value).toContain("zmk-feature-runtime-combo");
  await user.clear(repository);
  await user.paste("https://github.com/example/my-config.git");
  await user.click(dialog.getByText(/^Features \(/));
  const stackUsage = dialog.getByRole("checkbox", { name: "Stack Usage" });
  expect(dialog.getAllByRole("checkbox", { checked: false })).toEqual([
    stackUsage,
  ]);
  expect(preview.value).not.toContain("zmk-module-devtool");
  await user.click(stackUsage);
  expect(preview.value).toContain("zmk-module-devtool");
  await user.click(dialog.getByRole("checkbox", { name: "Combos" }));
  expect(preview.value).toContain(
    "Input repository: https://github.com/example/my-config",
  );
  expect(preview.value).not.toContain("zmk-feature-runtime-combo");
  expect(preview.value).toContain("west zmk-renode-test");
  expect(preview.value).toContain("UF2");
  expect(preview.value.split("\n")[0]).toContain("Level 2");
  expect(preview.value).not.toMatch(/Codex Work|Claude Cowork|Muse/);

  await user.click(dialog.getByRole("button", { name: "Copy prompt" }));
  expect(await navigator.clipboard.readText()).toBe(preview.value);
  expect(dialog.getByRole("status")).toHaveTextContent("Prompt copied.");
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  expect(screen.getByLabelText("Current zmk-config repository")).toHaveValue(
    "https://github.com/cormoran/zmk-keyboard-dya-dash",
  );
  const reopenedPrompt =
    screen.getByLabelText<HTMLTextAreaElement>("Firmware prompt").value;
  expect(reopenedPrompt).toContain("zmk-feature-runtime-combo");
  expect(reopenedPrompt).not.toContain("zmk-module-devtool");
});

it("keeps Demo unfilled and disables copy for an invalid URL or an empty selection", async () => {
  const { user, trigger } = renderLink("DYA2", "demo");
  await user.click(trigger);
  const repository = screen.getByLabelText("Current zmk-config repository");
  const copy = screen.getByRole("button", { name: "Copy prompt" });
  expect(repository).toHaveValue("");
  expect(copy).toBeDisabled();

  await user.click(repository);
  await user.paste("https://github.com/example/config/tree/main");
  expect(repository).toBeInvalid();
  expect(copy).toBeDisabled();

  await user.clear(repository);
  await user.paste("https://github.com/example/config");
  expect(copy).toBeEnabled();
  await user.click(screen.getByText(/^Features \(/));
  for (const feature of screen.getAllByRole("checkbox", { checked: true })) {
    await user.click(feature);
  }
  expect(copy).toBeDisabled();
});

it.each([
  ["ja", "対応させる機能:", "ロータリーエンコーダー設定"],
  ["zh", "所需功能:", "旋转编码器配置"],
] as const)(
  "writes the generated instructions in %s",
  (language, heading, feature) => {
    const repository = "https://github.com/example/zmk-config";
    const prompt = buildFirmwarePrompt(
      repository,
      "DYA2",
      ["encoder"],
      language,
    );
    expect(prompt.split("\n")[0]).toContain("/developer-guide/level-2");
    expect(prompt).not.toMatch(/Codex Work|Claude Cowork|Muse/);
    expect(prompt).toContain(repository);
    expect(prompt).toContain(heading);
    expect(prompt).toContain(feature);
    expect(prompt).toContain("west zmk-renode-test");
    expect(prompt).not.toContain("Requested features:");
  },
);
