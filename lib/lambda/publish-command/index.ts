import {
  IoTDataPlaneClient,
  PublishCommand,
} from "@aws-sdk/client-iot-data-plane";

const client = new IoTDataPlaneClient({});

export const handler = async (event: {
  thingName: string;
  payload: object;
}) => {
  const { thingName, payload } = event;
  const topic = `devices/${thingName}/cmd`;

  try {
    await client.send(
      new PublishCommand({
        topic,
        payload: Buffer.from(JSON.stringify(payload)),
        qos: 0,
      })
    );
    return { success: true, topic };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
