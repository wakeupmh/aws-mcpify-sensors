import { IoTClient, DescribeThingCommand } from "@aws-sdk/client-iot";

const client = new IoTClient({});

export const handler = async (event: { thingName: string }) => {
  const { thingName } = event;
  try {
    const response = await client.send(
      new DescribeThingCommand({ thingName })
    );
    return {
      thingName: response.thingName,
      thingArn: response.thingArn,
      attributes: response.attributes ?? {},
      version: response.version,
    };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
