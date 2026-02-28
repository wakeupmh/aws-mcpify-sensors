import * as cdk from "aws-cdk-lib";
import * as iot from "aws-cdk-lib/aws-iot";
import * as iam from "aws-cdk-lib/aws-iam";
import * as cr from "aws-cdk-lib/custom-resources";
import * as lambdaNode from "aws-cdk-lib/aws-lambda-nodejs";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import { Construct } from "constructs";
import * as path from "path";

export interface IotStackProps extends cdk.StackProps {
  thingName?: string;
}

export class IotStack extends cdk.Stack {
  public readonly iotEndpoint: string;
  public readonly certSecretArn: string;

  constructor(scope: Construct, id: string, props: IotStackProps = {}) {
    super(scope, id, props);

    const thingName = props.thingName ?? "esp32-01";
    const secretName = `iot/${thingName}/cert`;

    new iot.CfnThing(this, "Esp32Thing", { thingName });

    const policy = new iot.CfnPolicy(this, "Esp32Policy", {
      policyName: `${thingName}-policy`,
      policyDocument: {
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: [
              "iot:Connect",
              "iot:Publish",
              "iot:Subscribe",
              "iot:Receive",
              "iot:GetThingShadow",
              "iot:UpdateThingShadow",
            ],
            Resource: "*",
          },
        ],
      },
    });

    const provisionerFn = new lambdaNode.NodejsFunction(
      this,
      "CertProvisioner",
      {
        runtime: lambda.Runtime.NODEJS_20_X,
        entry: path.join(
          __dirname,
          "../lambda/iot-cert-provisioner/index.ts"
        ),
        timeout: cdk.Duration.seconds(30),
        initialPolicy: [
          new iam.PolicyStatement({
            actions: [
              "iot:CreateKeysAndCertificate",
              "iot:DeleteCertificate",
              "iot:UpdateCertificate",
              "iot:AttachPolicy",
              "iot:DetachPolicy",
              "iot:AttachThingPrincipal",
              "iot:DetachThingPrincipal",
            ],
            resources: ["*"],
          }),
          new iam.PolicyStatement({
            actions: [
              "secretsmanager:CreateSecret",
              "secretsmanager:DeleteSecret",
            ],
            resources: [
              `arn:aws:secretsmanager:${this.region}:${this.account}:secret:${secretName}*`,
            ],
          }),
        ],
      }
    );

    // Ensure policy exists before provisioner runs
    provisionerFn.node.addDependency(policy);

    const certResource = new cr.AwsCustomResource(this, "CertResource", {
      onCreate: {
        service: "Lambda",
        action: "invoke",
        parameters: {
          FunctionName: provisionerFn.functionName,
          Payload: JSON.stringify({
            RequestType: "Create",
            ResourceProperties: {
              thingName,
              policyName: policy.policyName,
              secretName,
            },
          }),
        },
        physicalResourceId: cr.PhysicalResourceId.fromResponse("CertificateId"),
      },
      onDelete: {
        service: "Lambda",
        action: "invoke",
        parameters: {
          FunctionName: provisionerFn.functionName,
          Payload: JSON.stringify({
            RequestType: "Delete",
            ResourceProperties: {
              thingName,
              policyName: policy.policyName,
              secretName,
            },
          }),
        },
        physicalResourceId: cr.PhysicalResourceId.fromResponse("PhysicalResourceId"),
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ["lambda:InvokeFunction"],
          resources: [provisionerFn.functionArn],
        }),
      ]),
    });

    const secret = secretsmanager.Secret.fromSecretNameV2(
      this,
      "CertSecret",
      secretName
    );
    this.certSecretArn = secret.secretArn;

    const endpointResource = new cr.AwsCustomResource(this, "IotEndpoint", {
      onCreate: {
        service: "IoT",
        action: "describeEndpoint",
        parameters: { endpointType: "iot:Data-ATS" },
        physicalResourceId: cr.PhysicalResourceId.fromResponse("endpointAddress"),
      },
      policy: cr.AwsCustomResourcePolicy.fromSdkCalls({
        resources: cr.AwsCustomResourcePolicy.ANY_RESOURCE,
      }),
    });

    this.iotEndpoint = endpointResource.getResponseField("endpointAddress");

    new cdk.CfnOutput(this, "IotEndpointOutput", { value: this.iotEndpoint });
    new cdk.CfnOutput(this, "CertSecretArn", {
      value: this.certSecretArn,
      description: "Retrieve cert + private key for ESP32 firmware",
    });
    new cdk.CfnOutput(this, "ThingName", { value: thingName });
  }
}
