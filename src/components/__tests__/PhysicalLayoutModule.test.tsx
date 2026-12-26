import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PhysicalLayoutModule } from "../PhysicalLayoutModule";
import { ModulePreviewContext } from "../../contexts/ModulePreviewContext";
import { useRuntimeInputProcessor } from "../../hooks/useRuntimeInputProcessor";

jest.mock("../../hooks/useRuntimeInputProcessor");

test("offers only unique, explicitly linked processors and passes the chosen ID", async () => {
  const user = userEvent.setup();
  const openProcessor = jest.fn();
  const loadProcessors = jest.fn();
  jest.mocked(useRuntimeInputProcessor).mockReturnValue({
    isAvailable: true,
    loadProcessors,
    processors: ["mouse", "scroll", "other", "duplicate", "duplicate"].map(
      (name, id) => ({ name, id, activeLayers: id === 0 ? 0 : 1 << 3 }),
    ),
  } as unknown as ReturnType<typeof useRuntimeInputProcessor>);
  const preview = (layer: { id: number; name: string }) => (
    <ModulePreviewContext.Provider
      value={{ encoder: () => undefined, openProcessor }}
    >
      <PhysicalLayoutModule
        layer={layer}
        module={{
          kind: "trackball",
          enabled: true,
          identifier: "tb",
          displayName: "Ball",
          label: "Trackball",
          attrs: { x: 0, y: 0, width: 150, height: 150, r: 0, rx: 0, ry: 0 },
          links: ["mouse", "scroll", "missing", "duplicate", "other"].map(
            (deviceIdentifier) => ({
              deviceIdentifier,
              subsystemIdentifier:
                deviceIdentifier === "other" ? "other" : "cormoran_rip",
            }),
          ),
        }}
      />
    </ModulePreviewContext.Provider>
  );
  const { rerender } = render(preview({ id: 3, name: "Lower" }));
  expect(loadProcessors).not.toHaveBeenCalled();
  await user.hover(screen.getByRole("button", { name: "Ball" }));
  const tip = within(await screen.findByRole("dialog"));
  expect(tip.getAllByRole("button")).toHaveLength(2);
  expect(tip.getAllByRole("group")).toHaveLength(1);
  expect(
    within(tip.getByRole("group", { name: "Active on layer Lower" }))
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(["mouse", "scroll"]);
  rerender(preview({ id: 7, name: "Raise" }));
  const [current, others] = tip.getAllByRole("group");
  expect(current).toHaveAccessibleName("Active on layer Raise");
  expect(others).toHaveAccessibleName("Active on other layers");
  expect(within(current).getByRole("button", { name: /mouse/ })).toBeVisible();
  await user.click(within(others).getByRole("button", { name: /scroll/ }));
  expect(openProcessor).toHaveBeenCalledWith({ id: 1, name: "scroll" });
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});
