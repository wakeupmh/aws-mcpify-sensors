import * as cdk from "aws-cdk-lib";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNode from "aws-cdk-lib/aws-lambda-nodejs";
import { Construct } from "constructs";
import * as path from "path";

// Amazon Nova Lite v1 — fast, cost-efficient multimodal model on Bedrock
export const NOVA_LITE_MODEL_ID = "us.amazon.nova-lite-v1:0";

export interface AgentStackProps extends cdk.StackProps {
  gatewayUrl: string;
  cognitoClientId: string;
  cognitoTokenUrl: string;
  userPoolId: string;
}

export class AgentStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AgentStackProps) {
    super(scope, id, props);

    // Bedrock permissions for Amazon Nova Lite
    const bedrockPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ["bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
      resources: [
        `arn:aws:bedrock:${this.region}::foundation-model/${NOVA_LITE_MODEL_ID}`,
        `arn:aws:bedrock:${this.region}:${this.account}:inference-profile/${NOVA_LITE_MODEL_ID}`,
      ],
    });

    // Permission to retrieve the Cognito app client secret at runtime
    const cognitoPolicy = new iam.PolicyStatement({
      effect: iam.Effect.ALLOW,
      actions: ["cognito-idp:DescribeUserPoolClient"],
      resources: [
        `arn:aws:cognito-idp:${this.region}:${this.account}:userpool/${props.userPoolId}`,
      ],
    });

    const agentFn = new lambdaNode.NodejsFunction(this, "SensorAgent", {
      functionName: "sensors-agent",
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(__dirname, "../lambda/agent/index.ts"),
      handler: "handler",
      timeout: cdk.Duration.seconds(60),
      memorySize: 512,
      environment: {
        GATEWAY_URL: props.gatewayUrl,
        CLIENT_ID: props.cognitoClientId,
        COGNITO_TOKEN_URL: props.cognitoTokenUrl,
        USER_POOL_ID: props.userPoolId,
        BEDROCK_MODEL_ID: NOVA_LITE_MODEL_ID,
      },
      initialPolicy: [bedrockPolicy, cognitoPolicy],
      bundling: {
        externalModules: [],
        minify: true,
        sourceMap: false,
      },
    });

    new cdk.CfnOutput(this, "AgentFunctionArn", {
      value: agentFn.functionArn,
      description: "Invoke with { message: '...' } to query sensors via Nova Lite",
    });

    new cdk.CfnOutput(this, "ModelId", {
      value: NOVA_LITE_MODEL_ID,
    });

    new cdk.CfnOutput(this, "InvokeExample", {
      value: `aws lambda invoke --function-name sensors-agent --payload '{"message":"What is the humidity on esp32-01?"}' response.json && cat response.json`,
      description: "Example invocation",
    });
  }
}
