import {
  IoTDataPlaneClient,
  GetThingShadowCommand,
} from "@aws-sdk/client-iot-data-plane";

const client = new IoTDataPlaneClient({});

export const handler = async (event: { thingName: string }) => {
  const { thingName } = event;
  try {
    const response = await client.send(
      new GetThingShadowCommand({ thingName })
    );

    if (!response.payload) {
      return { error: "shadow_not_initialized", thingName };
    }

    const shadow = JSON.parse(Buffer.from(response.payload).toString());
    return shadow.state.reported as {
      humidity: number;
      moisture: number;
      timestamp: number;
    };
  } catch (e: any) {
    if (e.name === "ResourceNotFoundException") {
      return { error: "device_not_found", thingName };
    }
    return { error: "iot_error", message: e.message };
  }
};
