#!/usr/bin/env node
import * as cdk from "aws-cdk-lib";
import { Aspects } from "aws-cdk-lib";
import { RapidStack } from "../lib/rapid-stack";
import {
  extractContextParameters,
  resolveParameters,
} from "../lib/parameter-schema";
import { AwsSolutionsChecks } from "cdk-nag";

const app = new cdk.App();

// コマンドライン引数からパラメータを抽出
const contextParams = extractContextParameters(app);

// パラメータの解決とバリデーション
// (parameter.tsのデフォルト値 < parameter.tsのユーザー指定値 < コマンドライン引数の順で優先)
const parameters = resolveParameters(contextParams);

// Temporary development deployment: do not create the CloudFront WAF stack.
new RapidStack(app, "RapidStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION || "us-west-2",
  },
  // Preserve the existing CloudFront IPv6 setting independently of WAF.
  enableIpV6: parameters.allowedIpV6AddressRanges.length > 0,
  // カスタムパラメータを追加
  parameters: parameters,
});

// Add AWS Solutions Checks
Aspects.of(app).add(new AwsSolutionsChecks());

// Import and apply NagSuppressions for specific issues
import { applyNagSuppressions } from "../lib/nag-suppressions";

// Apply suppressions after stacks are constructed (and before synth)
const stacks = app.node.children.filter((child) => child instanceof cdk.Stack);
for (const stack of stacks) {
  if (stack instanceof RapidStack) {
    applyNagSuppressions(stack);
  }
}
