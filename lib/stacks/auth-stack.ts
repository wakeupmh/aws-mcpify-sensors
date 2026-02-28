import * as cdk from "aws-cdk-lib";
import * as cognito from "aws-cdk-lib/aws-cognito";
import { Construct } from "constructs";

export class AuthStack extends cdk.Stack {
  public readonly userPoolArn: string;
  public readonly userPoolClientId: string;
  public readonly userPoolId: string;
  public readonly discoveryUrl: string;
  public readonly cognitoTokenUrl: string;

  constructor(scope: Construct, id: string, props: cdk.StackProps) {
    super(scope, id, props);

    const userPool = new cognito.UserPool(this, "SensorsUserPool", {
      userPoolName: "sensors-user-pool",
      selfSignUpEnabled: false,
      signInAliases: { email: true },
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // Resource server must be created before client so the scope exists
    const resourceServer = new cognito.UserPoolResourceServer(
      this,
      "SensorsResourceServer",
      {
        userPool,
        identifier: "sensors",
        scopes: [
          {
            scopeName: "invoke",
            scopeDescription: "Invoke IoT MCP tools",
          },
        ],
      }
    );

    const client = new cognito.UserPoolClient(this, "SensorsUserPoolClient", {
      userPool,
      userPoolClientName: "sensors-agent-client",
      generateSecret: true,
      oAuth: {
        flows: { clientCredentials: true },
        scopes: [cognito.OAuthScope.custom("sensors/invoke")],
      },
    });
    client.node.addDependency(resourceServer);

    const domain = new cognito.UserPoolDomain(this, "SensorsUserPoolDomain", {
      userPool,
      cognitoDomain: {
        domainPrefix: `sensors-${this.account}`,
      },
    });

    this.userPoolArn = userPool.userPoolArn;
    this.userPoolClientId = client.userPoolClientId;
    this.userPoolId = userPool.userPoolId;
    this.discoveryUrl = `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}/.well-known/openid-configuration`;
    this.cognitoTokenUrl = `https://${domain.domainName}.auth.${this.region}.amazoncognito.com/oauth2/token`;

    new cdk.CfnOutput(this, "UserPoolId", { value: userPool.userPoolId });
    new cdk.CfnOutput(this, "UserPoolClientId", {
      value: client.userPoolClientId,
    });
    new cdk.CfnOutput(this, "DiscoveryUrl", { value: this.discoveryUrl });
    new cdk.CfnOutput(this, "CognitoDomain", {
      value: `https://${domain.domainName}.auth.${this.region}.amazoncognito.com`,
    });
  }
}
