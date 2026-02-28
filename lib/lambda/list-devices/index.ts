import { IoTClient, ListThingsCommand } from "@aws-sdk/client-iot";

const client = new IoTClient({});

export const handler = async (_event: object) => {
  try {
    const devices: string[] = [];
    let nextToken: string | undefined;

    do {
      const response = await client.send(
        new ListThingsCommand({ nextToken })
      );
      const names = (response.things ?? [])
        .map((t) => t.thingName)
        .filter((name): name is string => !!name);
      devices.push(...names);
      nextToken = response.nextToken;
    } while (nextToken);

    return { devices };
  } catch (e: any) {
    return { error: "iot_error", message: e.message };
  }
};
