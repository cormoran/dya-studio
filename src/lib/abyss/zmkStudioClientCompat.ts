import { call_rpc as callStudioRpc } from "@zmkfirmware/zmk-studio-ts-client";

export * from "@zmkfirmware/zmk-studio-ts-client";

// adapter-zmk 0.0.1 can export this legacy name but looks up the canonical
// name during writeback. Keep the firmware's behavior ID and parameter metadata.
export const call_rpc: typeof callStudioRpc = async (connection, request) => {
  const response = await callStudioRpc(connection, request);
  const details = response.behaviors?.getBehaviorDetails;
  if (details?.displayName !== "Mouse Key Press") return response;

  return {
    ...response,
    behaviors: {
      ...response.behaviors,
      getBehaviorDetails: { ...details, displayName: "Mouse Button Press" },
    },
  };
};
