import type { Config } from "jest";

const config: Config = {
  testEnvironment: "node",
  preset: "ts-jest",
  setupFilesAfterFramework: ["aws-sdk-client-mock-jest"],
};

export default config;
