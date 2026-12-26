import { candidates, describe as catalog, validatePlan } from "../settingsAi";
import { Setting } from "../../proto/cormoran/zmk/custom_settings/custom_settings";

const speed = Setting.create({
  key: "speed",
  source: 1,
  value: { int32Value: 5 },
  meta: {
    confidentiality: 2,
    constraints: [
      { range: { min: { int32Value: 1 }, max: { int32Value: 10 } } },
    ],
  },
});
const enabled = Setting.create({
  key: "enabled",
  value: { boolValue: true },
  meta: { confidentiality: 2 },
});
const mode = Setting.create({
  key: "mode",
  value: { stringValue: "a" },
  meta: {
    confidentiality: 2,
    constraints: [
      { options: { values: [{ stringValue: "a" }, { stringValue: "b" }] } },
    ],
  },
});
const items = candidates([speed, enabled, mode]);
const plan = (changes: unknown[]) =>
  validatePlan({ message: "ok", changes }, items).changes;
test("only public constrained scalars leave the app", () => {
  const hidden = [
    Setting.create({ key: "private", value: { boolValue: true } }),
    Setting.create({
      key: "personal",
      meta: { confidentiality: 1 },
      value: { boolValue: true },
    }),
    { ...speed, source: 0xffffffff },
    { ...enabled, value: { stringValue: "secret" } },
    { ...enabled, value: { int32Value: 12 } },
  ];
  expect(candidates(hidden)).toEqual([]);
  expect(catalog(items, ["demo"])[0]).toEqual({
    id: 0,
    subsystem: "demo",
    source: 1,
    key: "speed",
    current: 5,
    min: 1,
    max: 10,
  });
});
test("maps typed edits back to the original target, skipping unchanged values", () => {
  expect(
    plan([
      { id: 0, value: 10 },
      { id: 1, value: false },
      { id: 2, value: "b" },
    ]).map((x) => x.next),
  ).toEqual([{ int32Value: 10 }, { boolValue: false }, { stringValue: "b" }]);
  expect(plan([{ id: 0, value: 5 }])).toEqual([]);
});
test.each([
  { id: 0, value: 11 },
  { id: 0, value: 1.2 },
  { id: 1, value: 1 },
  { id: 2, value: "c" },
  { id: 3, value: true },
  { id: 1, value: false, save: true },
])("rejects entire invalid plan %p", (bad) => {
  expect(() => plan([bad])).toThrow();
});

test("rejects duplicate writes", () => {
  expect(() =>
    plan([
      { id: 0, value: 1 },
      { id: 0, value: 2 },
    ]),
  ).toThrow();
});
