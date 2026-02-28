import { IoTClient, ListThingsCommand } from "@aws-sdk/client-iot";

const client = new IoTClient({});

export const handler = async (_event: object) => {
  try {
    const response = await client.send(new ListThingsCommand({}));
    const devices = (response.things ?? [])
      .map((t) => t.thingName)
      .filter((name): name is string => !!name);
    return { devices };
  } catch (e: any) {
    return { error: "iot_error", message: e.message };
  }
};
