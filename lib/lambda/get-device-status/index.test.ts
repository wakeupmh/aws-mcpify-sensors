import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import { IoTClient, DescribeThingCommand } from "@aws-sdk/client-iot";
import { handler } from "./index";

const iotMock = mockClient(IoTClient);

beforeEach(() => iotMock.reset());

test("returns thing metadata for a known device", async () => {
  iotMock.on(DescribeThingCommand).resolves({
    thingName: "esp32-01",
    thingArn: "arn:aws:iot:us-east-1:123456789012:thing/esp32-01",
    thingTypeName: undefined,
    attributes: { location: "greenhouse" },
    version: 1,
  });

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toEqual({
    thingName: "esp32-01",
    thingArn: "arn:aws:iot:us-east-1:123456789012:thing/esp32-01",
    attributes: { location: "greenhouse" },
    version: 1,
  });
});

test("returns device_not_found when thing does not exist", async () => {
  const err = Object.assign(new Error("Not found"), {
    name: "ResourceNotFoundException",
  });
  iotMock.on(DescribeThingCommand).rejects(err);

  const result = await handler({ thingName: "ghost" });

  expect(result).toEqual({ error: "device_not_found", thingName: "ghost" });
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(DescribeThingCommand).rejects(new Error("network error"));

  const result = await handler({ thingName: "esp32-01" });

  expect(result).toMatchObject({ error: "iot_error" });
});
