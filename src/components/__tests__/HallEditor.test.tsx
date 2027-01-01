import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Thresholds } from "../../proto/cormoran/hall/hall";
import { HallEditor } from "../HallEditor";

function setup() {
  const apply = jest.fn().mockResolvedValue(undefined);
  const close = jest.fn();
  const extra = {
    exclusiveMs: 0,
    behaviorId: 10,
    param1: 0,
    param2: 4,
    threshold: 80,
  };
  render(
    <HallEditor
      id={41}
      label="B"
      initial={Thresholds.create({ primary: 25, globalPrimary: 25, extra })}
      apply={apply}
      close={close}
      behaviors={new Map()}
      layers={[]}
    />,
  );
  return { apply, close, extra };
}
it("rejects equal thresholds and preserves zero parameters for earlier extra triggers", async () => {
  const { apply, close, extra } = setup();
  const slider = screen.getByLabelText("Extra threshold");
  const save = screen.getByText("Apply");
  fireEvent.change(slider, { target: { value: "25" } });
  expect(save).toBeDisabled();
  fireEvent.change(slider, { target: { value: "3" } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(save);
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(apply).toHaveBeenCalledWith(41, 0, { ...extra, threshold: 3 }, 0);
});
it("keeps the draft on failure and supports removing the extra trigger", async () => {
  const { apply, close } = setup();
  apply.mockRejectedValueOnce(new Error());
  fireEvent.click(screen.getByLabelText("Use global threshold"));
  fireEvent.change(screen.getByLabelText("Primary threshold"), {
    target: { value: "100" },
  });
  fireEvent.click(screen.getByText("Remove extra behavior"));
  fireEvent.click(screen.getByText("Apply"));
  expect(await screen.findByRole("alert")).toBeInTheDocument();
  expect(close).not.toHaveBeenCalled();
  expect(apply).toHaveBeenCalledWith(41, 100, undefined, 0);
  fireEvent.click(screen.getByText("Cancel"));
  expect(apply).toHaveBeenCalledTimes(1);
});
it("writes exclusive timing together with the selected behavior", async () => {
  const { apply, extra, close } = setup();
  fireEvent.click(screen.getByLabelText("Only one action per press"));
  fireEvent.change(screen.getByLabelText(/Deep press window/), {
    target: { value: "250" },
  });
  fireEvent.click(screen.getByText("Apply"));
  await waitFor(() => expect(close).toHaveBeenCalled());
  expect(apply).toHaveBeenCalledWith(41, 0, { ...extra, exclusiveMs: 250 }, 0);
});
