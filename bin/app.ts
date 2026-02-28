#!/usr/bin/env node
import "source-map-support/register";
import * as cdk from "aws-cdk-lib";
import { AuthStack } from "../lib/stacks/auth-stack";
import { LambdaStack } from "../lib/stacks/lambda-stack";
import { GatewayStack } from "../lib/stacks/gateway-stack";
import { IotStack } from "../lib/stacks/iot-stack";
import { AgentStack } from "../lib/stacks/agent-stack";

const app = new cdk.App();

const env = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? "us-east-1",
};

const iotStack = new IotStack(app, "SensorsIotStack", { env });
const authStack = new AuthStack(app, "SensorsAuthStack", { env });
const lambdaStack = new LambdaStack(app, "SensorsLambdaStack", { env });
const gatewayStack = new GatewayStack(app, "SensorsGatewayStack", {
  env,
  userPoolArn: authStack.userPoolArn,
  userPoolClientId: authStack.userPoolClientId,
  cognitoDiscoveryUrl: authStack.discoveryUrl,
  lambdas: lambdaStack.lambdas,
});

new AgentStack(app, "SensorsAgentStack", {
  env,
  gatewayUrl: gatewayStack.gatewayUrl,
  cognitoClientId: authStack.userPoolClientId,
  cognitoTokenUrl: authStack.cognitoTokenUrl,
  userPoolId: authStack.userPoolId,
});
