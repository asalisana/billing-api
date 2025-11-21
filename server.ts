import express from "express";
import { getLatest } from "./src/download";

const app = express();

app.get("/latest", getLatest);

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
