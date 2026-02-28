import * as cdk from "aws-cdk-lib";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNode from "aws-cdk-lib/aws-lambda-nodejs";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";
import * as path from "path";

export interface SensorLambdas {
  getSensorReadings: lambdaNode.NodejsFunction;
  publishCommand: lambdaNode.NodejsFunction;
  listDevices: lambdaNode.NodejsFunction;
  getDeviceStatus: lambdaNode.NodejsFunction;
}

export class LambdaStack extends cdk.Stack {
  public readonly lambdas: SensorLambdas;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    const iotPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: [
        "iot:GetThingShadow",
        "iot:UpdateThingShadow",
        "iot:Publish",
        "iot:ListThings",
        "iot:DescribeThing",
      ],
      resources: ["*"],
    });

    const makeFunction = (name: string, entry: string) =>
      new lambdaNode.NodejsFunction(this, name, {
        functionName: name,
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(__dirname, "../lambda", entry, "index.ts"),
        handler: "handler",
        timeout: cdk.Duration.seconds(10),
        initialPolicy: [iotPolicy],
        bundling: {
          externalModules: [],
          minify: true,
          sourceMap: false,
        },
      });

    this.lambdas = {
      getSensorReadings: makeFunction(
        "sensors-get-sensor-readings",
        "get-sensor-readings"
      ),
      publishCommand: makeFunction("sensors-publish-command", "publish-command"),
      listDevices: makeFunction("sensors-list-devices", "list-devices"),
      getDeviceStatus: makeFunction(
        "sensors-get-device-status",
        "get-device-status"
      ),
    };

    Object.entries(this.lambdas).forEach(([key, fn]) => {
      new cdk.CfnOutput(this, `${key}Arn`, { value: fn.functionArn });
    });
  }
}
