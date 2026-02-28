import {
  IoTClient,
  CreateKeysAndCertificateCommand,
  AttachPolicyCommand,
  AttachThingPrincipalCommand,
  DeleteCertificateCommand,
  DetachPolicyCommand,
  DetachThingPrincipalCommand,
  UpdateCertificateCommand,
} from "@aws-sdk/client-iot";
import {
  SecretsManagerClient,
  CreateSecretCommand,
  DeleteSecretCommand,
} from "@aws-sdk/client-secrets-manager";

const iot = new IoTClient({});
const sm = new SecretsManagerClient({});

export const handler = async (event: any) => {
  const { RequestType, ResourceProperties, PhysicalResourceId } = event;
  const { thingName, policyName, secretName } = ResourceProperties;

  if (RequestType === "Create") {
    const cert = await iot.send(
      new CreateKeysAndCertificateCommand({ setAsActive: true })
    );
    await iot.send(
      new AttachPolicyCommand({
        policyName,
        target: cert.certificateArn!,
      })
    );
    await iot.send(
      new AttachThingPrincipalCommand({
        thingName,
        principal: cert.certificateArn!,
      })
    );
    await sm.send(
      new CreateSecretCommand({
        Name: secretName,
        SecretString: JSON.stringify({
          certificatePem: cert.certificatePem,
          privateKey: cert.keyPair?.PrivateKey,
          certificateArn: cert.certificateArn,
          certificateId: cert.certificateId,
        }),
      })
    );
    return {
      PhysicalResourceId: cert.certificateId,
      Data: { CertificateArn: cert.certificateArn },
    };
  }

  if (RequestType === "Delete") {
    await iot.send(
      new DetachThingPrincipalCommand({
        thingName,
        principal: PhysicalResourceId,
      })
    );
    await iot.send(
      new DetachPolicyCommand({
        policyName,
        target: PhysicalResourceId,
      })
    );
    await iot.send(
      new UpdateCertificateCommand({
        certificateId: PhysicalResourceId,
        newStatus: "INACTIVE",
      })
    );
    await iot.send(
      new DeleteCertificateCommand({ certificateId: PhysicalResourceId })
    );
    await sm.send(
      new DeleteSecretCommand({
        SecretId: secretName,
        ForceDeleteWithoutRecovery: true,
      })
    );
  }

  return { PhysicalResourceId };
};
