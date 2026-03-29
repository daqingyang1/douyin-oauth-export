const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const express = require("express");

const app = express();

const CLIENT_KEY = process.env.CLIENT_KEY;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const REDIRECT_URI = process.env.REDIRECT_URI;
const SCOPE = "user_info,video.list";
const PORT = Number(process.env.PORT || 5000);
const HOST = "0.0.0.0";

const AUTH_URL = "https://open.douyin.com/platform/oauth/connect/";
const TOKEN_URL = "https://open.douyin.com/oauth/access_token/";
const USERINFO_URL = "https://open.douyin.com/oauth/userinfo/";
const VIDEO_LIST_URL = "https://open.douyin.com/video/list/";

const stateCache = new Set();

function buildAuthUrl() {
  const state = crypto.randomBytes(16).toString("hex");
  stateCache.add(state);

  const params = new URLSearchParams({
    client_key: CLIENT_KEY,
    response_type: "code",
    scope: SCOPE,
    redirect_uri: REDIRECT_URI,
    state
  });

  return `${AUTH_URL}?${params.toString()}`;
}

async function exchangeCodeForToken(code) {
  const body = new URLSearchParams({
    client_key: CLIENT_KEY,
    client_secret: CLIENT_SECRET,
    code,
    grant_type: "authorization_code"
  });

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const payload = await response.json();
  if (!response.ok || payload?.data?.error_code) {
    throw new Error(`换取 access_token 失败: ${JSON.stringify(payload)}`);
  }

  return payload.data;
}

async function getUserInfo(accessToken) {
  const response = await fetch(USERINFO_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "access-token": accessToken
    }
  });

  const payload = await response.json();
  if (!response.ok || payload?.data?.error_code) {
    throw new Error(`获取用户信息失败: ${JSON.stringify(payload)}`);
  }

  return payload.data;
}

async function getAllVideos(accessToken) {
  const response = await fetch(VIDEO_LIST_URL, {
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      "access-token": accessToken
    }
  });

  const payload = await response.json();
  if (!response.ok || payload?.data?.error_code) {
    throw new Error(`获取视频列表失败: ${JSON.stringify(payload)}`);
  }

  const data = payload.data || {};
  const items = Array.isArray(data.list) ? data.list : [];

  if (data.has_more) {
    throw new Error("接口返回 has_more=true，请补充分页参数后再拉取全量数据。");
  }

  return items;
}

function csvEscape(value) {
  const text = String(value ?? "");
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function exportCsv(rows, filePath) {
  const header = ["video_id", "item_id", "title", "share_url", "create_time"];
  const lines = [header.join(",")];

  for (const row of rows) {
    lines.push(header.map((key) => csvEscape(row[key])).join(","));
  }

  fs.writeFileSync(filePath, `${lines.join("\n")}\n`, "utf8");
}

app.get("/", (req, res) => {
  if (!CLIENT_KEY || !CLIENT_SECRET || !REDIRECT_URI) {
    res.status(500).send("缺少环境变量：CLIENT_KEY、CLIENT_SECRET、REDIRECT_URI");
    return;
  }

  res.redirect(buildAuthUrl());
});

app.get("/callback", async (req, res) => {
  try {
    const { code, state } = req.query;

    if (!code || !state || !stateCache.has(String(state))) {
      res.status(400).send("非法回调，请检查 state 或 redirect_uri 配置。");
      return;
    }

    stateCache.delete(String(state));

    const tokenData = await exchangeCodeForToken(String(code));
    const userInfo = await getUserInfo(tokenData.access_token);
    const videos = await getAllVideos(tokenData.access_token);

    const rows = videos.map((item) => ({
      video_id: item.video_id ?? "",
      item_id: item.item_id ?? "",
      title: item.title ?? "",
      share_url: item.share_url ?? "",
      create_time: item.create_time ?? ""
    }));

    const outputPath = path.join(__dirname, "douyin_titles.csv");
    exportCsv(rows, outputPath);

    res.send(
      `授权成功，用户：${userInfo.nickname ?? "unknown"}，已导出 ${rows.length} 条记录到 ${outputPath}`
    );
  } catch (error) {
    res.status(500).send(error.message);
  }
});

app.get("/health", (req, res) => {
  res.json({ ok: true });
});

app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});
