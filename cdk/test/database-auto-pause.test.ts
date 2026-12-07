import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Match, Template } from "aws-cdk-lib/assertions";
import { Database, DatabaseProps } from "../lib/constructs/database";

function databaseTemplate(props: Omit<DatabaseProps, "vpc">): Template {
  const app = new cdk.App();
  const stack = new cdk.Stack(app, "DatabaseTest");
  const vpc = new ec2.Vpc(stack, "Vpc", { maxAzs: 2 });
  new Database(stack, "Database", { vpc, ...props });
  return Template.fromStack(stack);
}

describe("Aurora Serverless v2 auto-pause", () => {
  test("uses Aurora MySQL 3.10.6 with zero ACUs and a thirty-minute pause", () => {
    const template = databaseTemplate({
      minCapacity: 0,
      maxCapacity: 1,
      autoPause: true,
      autoPauseSeconds: 1800,
    });
    template.hasResourceProperties("AWS::RDS::DBCluster", {
      Engine: "aurora-mysql",
      EngineVersion: "8.0.mysql_aurora.3.10.6",
      ServerlessV2ScalingConfiguration: {
        MinCapacity: 0,
        MaxCapacity: 1,
        SecondsUntilAutoPause: 1800,
      },
    });
    template.resourceCountIs("AWS::RDS::DBInstance", 1);
    template.hasResourceProperties("AWS::RDS::DBInstance", {
      DBInstanceClass: "db.serverless",
    });
  });

  test("applies autoPause even when a nonzero minimum was supplied", () => {
    databaseTemplate({ autoPause: true, minCapacity: 0.5, autoPauseSeconds: 600 })
      .hasResourceProperties("AWS::RDS::DBCluster", {
        ServerlessV2ScalingConfiguration: {
          MinCapacity: 0,
          MaxCapacity: 1,
          SecondsUntilAutoPause: 600,
        },
      });
  });

  test("keeps the original capacity when auto-pause is disabled", () => {
    databaseTemplate({ autoPause: false }).hasResourceProperties("AWS::RDS::DBCluster", {
      ServerlessV2ScalingConfiguration: {
        MinCapacity: 0.5,
        MaxCapacity: 1,
        SecondsUntilAutoPause: Match.absent(),
      },
    });
  });
});
