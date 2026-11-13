// Creates the private bucket if it is missing, then checks a full write/read/delete round trip
// and that the object cannot be read without a signature.
import { CreateBucketCommand, GetBucketPolicyCommand, HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";

import { readStorageEnv } from "@/lib/env";
import { fileStorage } from "@/lib/storage";

async function main() {
  const env = readStorageEnv();
  const client = new S3Client({
    endpoint: env.endpoint,
    region: env.region,
    forcePathStyle: true,
    credentials: { accessKeyId: env.accessKeyId, secretAccessKey: env.secretAccessKey },
  });

  try {
    await client.send(new HeadBucketCommand({ Bucket: env.bucket }));
    console.log(`bucket ${env.bucket}: exists`);
  } catch {
    await client.send(new CreateBucketCommand({ Bucket: env.bucket }));
    console.log(`bucket ${env.bucket}: created`);
  }

  try {
    await client.send(new GetBucketPolicyCommand({ Bucket: env.bucket }));
    throw new Error(`bucket ${env.bucket} has a policy; it must stay private`);
  } catch (error) {
    if ((error as { name?: string }).name !== "NoSuchBucketPolicy") throw error;
    console.log(`bucket ${env.bucket}: no public policy`);
  }

  const storage = fileStorage();
  const file = await storage.put({
    workspaceId: "healthcheck",
    fileName: "ping.txt",
    contentType: "text/plain",
    body: new TextEncoder().encode("ping"),
  });
  const text = new TextDecoder().decode(await storage.read(file.key));
  const signed = await fetch(await storage.signedUrl(file.key, 60));
  const anonymous = await fetch(`${env.endpoint}/${env.bucket}/${file.key}`);
  await storage.remove(file.key);
  console.log({ read: text, signed: signed.status, anonymous: anonymous.status });
  if (text !== "ping" || signed.status !== 200 || anonymous.status !== 403) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
