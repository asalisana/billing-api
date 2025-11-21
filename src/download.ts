import express, { Request, Response } from "express";
import { S3Client, ListObjectsV2Command, GetObjectCommand } from "@aws-sdk/client-s3";

const app = express();

const s3 = new S3Client({
  region: "ru-central1",
  endpoint: "https://storage.yandexcloud.net",
  credentials: {
    accessKeyId: process.env.YC_KEY_ID!,
    secretAccessKey: process.env.YC_SECRET!
  }
});

const BUCKET = "rulog-billing-s3-bucket";
const ROOT_PREFIX = "vms/";

function parseCsv(content: string) {
  const lines = content.trim().split("\n");
  const headers = lines[0].split("|").map(h => h.trim());

  return lines.slice(1).map(line => {
    const cols = line.split("|");
    const obj: any = {};
    headers.forEach((h, i) => {
      obj[h] = cols[i] ? cols[i].trim() : "";
    });
    return obj;
  });
}

async function listFolders(prefix: string): Promise<string[]> {
  const cmd = new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, Delimiter: "/" });
  const result = await s3.send(cmd);
  return (result.CommonPrefixes || []).map(p => p.Prefix!);
}

async function listFiles(prefix: string): Promise<string[]> {
  const cmd = new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix });
  const result = await s3.send(cmd);
  return (result.Contents || []).map(p => p.Key!);
}

function sortByNumberSuffix(arr: string[], prefix: string) {
  return arr.sort((a, b) => {
    const numA = parseInt(a.replace(prefix, "").replace(/\/$/, ""), 10);
    const numB = parseInt(b.replace(prefix, "").replace(/\/$/, ""), 10);
    return numA - numB;
  });
}

export async function getLatest(req: Request, res: Response) {
  try {
    // 1. Получаем последний JSON-файл
    const years = await listFolders(ROOT_PREFIX);
    const latestYear = years.sort().reverse()[0];

    const months = await listFolders(latestYear);
    const latestMonth = sortByNumberSuffix(months, `${latestYear}month=`).reverse()[0];

    const days = await listFolders(latestMonth);
    const latestDay = sortByNumberSuffix(days, `${latestMonth}day=`).reverse()[0];

    const files = await listFiles(latestDay);
    const latestJsonFile = files.filter(f => f.endsWith(".json")).sort().reverse()[0];

    const getJsonCmd = new GetObjectCommand({ Bucket: BUCKET, Key: latestJsonFile });
    const jsonResp = await s3.send(getJsonCmd);
    const jsonBytes = await jsonResp.Body?.transformToByteArray();
    const jsonData = JSON.parse(Buffer.from(jsonBytes!).toString());


    // 2. Читаем owners.csv
    const ownersCsvKey = "owners/owners.csv";
    const getCsvCmd = new GetObjectCommand({ Bucket: BUCKET, Key: ownersCsvKey });

    const csvResp = await s3.send(getCsvCmd);
    const csvBytes = await csvResp.Body?.transformToByteArray();
    const csvText = Buffer.from(csvBytes!).toString("utf-8");

    const owners = parseCsv(csvText);


    // 3. Создаем Map: vm_id → owner
    const ownersById = new Map(
      owners.map(o => [o.id, o.owner])
    );


    // 4. Добавляем owner прямо в VM объект
    const vmsWithOwner = jsonData.map((vm: any) => ({
      ...vm,
      owner: ownersById.get(vm.id) || null
    }));


    // 5. Отдаём результат
    res.json({
      jsonFile: latestJsonFile,
      ownersCsvFile: ownersCsvKey,
      count: vmsWithOwner.length,
      vms: vmsWithOwner
    });

  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
}



