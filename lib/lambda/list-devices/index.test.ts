import { mockClient } from "aws-sdk-client-mock";
import "aws-sdk-client-mock-jest";
import { IoTClient, ListThingsCommand } from "@aws-sdk/client-iot";
import { handler } from "./index";

const iotMock = mockClient(IoTClient);

beforeEach(() => iotMock.reset());

test("returns list of thing names", async () => {
  iotMock.on(ListThingsCommand).resolves({
    things: [
      { thingName: "esp32-01", thingArn: "arn:...", attributes: {} },
      { thingName: "esp32-02", thingArn: "arn:...", attributes: {} },
    ],
  });

  const result = await handler({});

  expect(result).toEqual({ devices: ["esp32-01", "esp32-02"] });
});

test("returns empty array when no devices registered", async () => {
  iotMock.on(ListThingsCommand).resolves({ things: [] });

  const result = await handler({});

  expect(result).toEqual({ devices: [] });
});

test("paginates through all results", async () => {
  iotMock
    .on(ListThingsCommand)
    .resolvesOnce({
      things: [{ thingName: "esp32-01" }],
      nextToken: "page2",
    })
    .resolvesOnce({
      things: [{ thingName: "esp32-02" }],
    });

  const result = await handler({});

  expect(result).toEqual({ devices: ["esp32-01", "esp32-02"] });
  expect(iotMock).toHaveReceivedCommandTimes(ListThingsCommand, 2);
});

test("returns iot_error for unexpected errors", async () => {
  iotMock.on(ListThingsCommand).rejects(new Error("service error"));

  const result = await handler({});

  expect(result).toMatchObject({ error: "iot_error" });
});
