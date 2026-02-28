import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import {
  IoTDataPlaneClient,
  PublishCommand,
} from "@aws-sdk/client-iot-data-plane";
import { handler } from "./index";

const iotMock = mockClient(IoTDataPlaneClient);

beforeEach(() => iotMock.reset());

test("publishes command to device topic", async () => {
  iotMock.on(PublishCommand).resolves({});

  const result = await handler({
    thingName: "esp32-01",
    payload: { action: "reset" },
  });

  expect(result).toEqual({ success: true, topic: "devices/esp32-01/cmd" });
  expect(iotMock).toHaveReceivedCommandWith(PublishCommand, {
    topic: "devices/esp32-01/cmd",
    qos: 0,
  });
});

// No device_not_found test: MQTT Publish at QoS 0 is fire-and-forget —
// the broker accepts the message regardless of whether the device exists.

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(PublishCommand).rejects(new Error("throttled"));

  const result = await handler({ thingName: "esp32-01", payload: {} });

  expect(result).toMatchObject({ error: "iot_error", message: "throttled" });
});
