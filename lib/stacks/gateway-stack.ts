import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import {
  CfnGateway,
  CfnGatewayTarget,
} from "aws-cdk-lib/aws-bedrockagentcore";
import { SensorLambdas } from "./lambda-stack";

export interface GatewayStackProps extends cdk.StackProps {
  userPoolArn: string;
  userPoolClientId: string;
  cognitoDiscoveryUrl: string;
  lambdas: SensorLambdas;
}

export class GatewayStack extends cdk.Stack {
  public readonly gatewayUrl: string;

  constructor(scope: Construct, id: string, props: GatewayStackProps) {
    super(scope, id, props);

    const gatewayRole = new iam.Role(this, "GatewayRole", {
      assumedBy: new iam.ServicePrincipal("bedrock.amazonaws.com"),
      inlinePolicies: {
        InvokeLambdas: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ["lambda:InvokeFunction"],
              resources: [
                props.lambdas.getSensorReadings.functionArn,
                props.lambdas.publishCommand.functionArn,
                props.lambdas.listDevices.functionArn,
                props.lambdas.getDeviceStatus.functionArn,
              ],
            }),
          ],
        }),
      },
    });

    const gateway = new CfnGateway(this, "SensorsGateway", {
      name: "sensors-iot-gateway",
      description: "ESP32 humidity and moisture sensors exposed as MCP tools",
      roleArn: gatewayRole.roleArn,
      protocolType: "MCP",
      protocolConfiguration: {
        mcp: {
          supportedVersions: ["2025-03-26"],
          searchType: "SEMANTIC",
        },
      },
      authorizerType: "CUSTOM_JWT",
      authorizerConfiguration: {
        customJwtAuthorizer: {
          allowedClients: [props.userPoolClientId],
          discoveryUrl: props.cognitoDiscoveryUrl,
        },
      },
    });

    type ToolDef = {
      toolName: string;
      description: string;
      inputSchema: CfnGatewayTarget.SchemaDefinitionProperty;
      lambda: cdk.aws_lambda.IFunction;
    };

    const tools: ToolDef[] = [
      {
        toolName: "get_sensor_readings",
        description:
          "Read current humidity and moisture values from an ESP32 device shadow",
        inputSchema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description:
                "IoT thing name of the ESP32 device, e.g. esp32-01",
            },
          },
          required: ["thingName"],
        },
        lambda: props.lambdas.getSensorReadings,
      },
      {
        toolName: "publish_command",
        description:
          "Send a command to an ESP32 device via MQTT. Currently only { action: 'reset' } is supported by the firmware (restarts the device). Other payloads will be delivered but silently ignored.",
        inputSchema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description: "IoT thing name of the ESP32 device",
            },
            payload: {
              type: "object",
              description:
                "Command payload JSON. Use { action: 'reset' } to restart the device.",
            },
          },
          required: ["thingName", "payload"],
        },
        lambda: props.lambdas.publishCommand,
      },
      {
        toolName: "list_devices",
        description: "List all ESP32 devices registered in AWS IoT Core",
        inputSchema: {
          type: "object",
          properties: {},
        },
        lambda: props.lambdas.listDevices,
      },
      {
        toolName: "get_device_status",
        description:
          "Get metadata and registration status for a specific ESP32 device",
        inputSchema: {
          type: "object",
          properties: {
            thingName: {
              type: "string",
              description: "IoT thing name of the ESP32 device",
            },
          },
          required: ["thingName"],
        },
        lambda: props.lambdas.getDeviceStatus,
      },
    ];

    tools.forEach(({ toolName, description, inputSchema, lambda }) => {
      new CfnGatewayTarget(this, `Target-${toolName}`, {
        gatewayIdentifier: gateway.attrGatewayIdentifier,
        name: toolName,
        description,
        targetConfiguration: {
          mcp: {
            lambda: {
              lambdaArn: lambda.functionArn,
              toolSchema: {
                inlinePayload: [{ name: toolName, description, inputSchema }],
              },
            },
          },
        },
      });
    });

    this.gatewayUrl = gateway.attrGatewayUrl;

    new cdk.CfnOutput(this, "GatewayUrl", {
      value: gateway.attrGatewayUrl,
      description: "MCP endpoint URL",
    });
    new cdk.CfnOutput(this, "GatewayId", {
      value: gateway.attrGatewayIdentifier,
    });
  }
}
