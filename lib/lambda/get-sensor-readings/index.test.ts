import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import {
  IoTDataPlaneClient,
  GetThingShadowCommand,
} from "@aws-sdk/client-iot-data-plane";
import type { GetThingShadowCommandOutput } from "@aws-sdk/client-iot-data-plane";
import { handler } from "./index";

const iotMock = mockClient(IoTDataPlaneClient);

beforeEach(() => iotMock.reset());

const makeShadow = (reported: object) =>
  Buffer.from(JSON.stringify({ state: { reported } })) as unknown as GetThingShadowCommandOutput["payload"];

test("returns humidity and moisture from device shadow", async () => {
  iotMock.on(GetThingShadowCommand).resolves({
    payload: makeShadow({ humidity: 62.3, moisture: 41.7, timestamp: 1709123456 }),
  });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({ humidity: 62.3, moisture: 41.7, timestamp: 1709123456 });
  expect(iotMock).toHaveReceivedCommandWith(GetThingShadowCommand, {
    thingName: "esp32-01",
  });
});

test("returns device_not_found when thing does not exist", async () => {
  const err = Object.assign(new Error("Not found"), {
    name: "ResourceNotFoundException",
  });
  iotMock.on(GetThingShadowCommand).rejects(err);

  const result = await handler({ thingName: "ghost" });

  expect(result).toEqual({ error: "device_not_found", thingName: "ghost" });
});

test("returns shadow_not_initialized when shadow payload is missing", async () => {
  iotMock.on(GetThingShadowCommand).resolves({ payload: undefined });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({ error: "shadow_not_initialized", thingName: "esp32-01" });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(GetThingShadowCommand).rejects(new Error("timeout"));

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toMatchObject({ error: "iot_error", message: "timeout" });
});
