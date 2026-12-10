// 処理待ちの列（SQS）。① 受付 Lambda が LINE のイベントを1つずつ入れ、② 処理 Lambda が取り出す。担当A
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";

export interface EventQueue {
  send(body: string): Promise<void>;
}

export function createSqsQueue(
  queueUrl: string,
  client: Pick<SQSClient, "send"> = new SQSClient({}),
): EventQueue {
  return {
    async send(body) {
      await client.send(new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: body }));
    },
  };
}
