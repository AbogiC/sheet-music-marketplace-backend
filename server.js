import "dotenv/config";
import express from "express";
import cors from "cors";
import multer from "multer";
import { google } from "googleapis";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { dirname } from "path";

import {
  collection,
  query,
  getDocs,
  where,
  orderBy,
  serverTimestamp,
  addDoc,
  updateDoc,
  doc,
  deleteDoc,
} from "firebase/firestore";
import { db } from "./firebase.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;

const allowedOrigins = ["http://localhost:3000"];

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);

      if (allowedOrigins.indexOf(origin) === -1) {
        const msg = `The CORS policy for this site does not allow access from the specified Origin: ${origin}`;
        return callback(new Error(msg), false);
      }
    },
    credentials: true,
  })
);
app.use(express.json());

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/");
  },
  filename: (req, file, cb) => {
    cb(null, Date.now() + "-" + file.originalname);
  },
});

const fileFilter = (req, file, cb) => {
  if (file.fieldname === "filePDF" && file.mimetype !== "application/pdf") {
    cb(new Error("Only PDF files are allowed for PDF upload"));
  } else if (
    file.fieldname === "fileAudio" &&
    !file.mimetype.startsWith("audio/")
  ) {
    cb(new Error("Only audio files are allowed for audio upload"));
  } else {
    cb(null, true);
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit per file
    files: 2, // max 2 files
  },
  fileFilter,
});

// Create uploads directory if it doesn't exist
if (!fs.existsSync("uploads")) {
  fs.mkdirSync("uploads");
}

// Google Drive API setup
const CLIENT_ID = process.env.CLIENT_ID;
const CLIENT_SECRET = process.env.CLIENT_SECRET;
const REDIRECT_URI = "https://developers.google.com/oauthplayground";
const REFRESH_TOKEN = process.env.REFRESH_TOKEN;

const oauth2Client = new google.auth.OAuth2(
  CLIENT_ID,
  CLIENT_SECRET,
  REDIRECT_URI
);

oauth2Client.setCredentials({ refresh_token: REFRESH_TOKEN });
const drive = google.drive({ version: "v3", auth: oauth2Client });

// Endpoint to fetch published sheet music
app.get("/api/sheet-music", async (req, res) => {
  try {
    const scoreQuery = query(
      collection(db, "sheet-music"),
      where("published", "==", true),
      orderBy("updatedAt", "desc")
    );
    const querySnapshot = await getDocs(scoreQuery);

    res.json({
      success: true,
      message: "Fetched successfully",
      data: querySnapshot.docs.map((doc) => ({
        id: doc.id,
        ...doc.data(),
      })),
    });
  } catch (error) {
    console.error("Error fetching sheet music:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Endpoint to handle file uploads
app.post(
  "/api/sheet-music/upload",
  upload.fields([
    { name: "filePDF", maxCount: 1 },
    { name: "fileAudio", maxCount: 1 },
  ]),
  (error, req, res, next) => {
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: `Multer error: ${error.message}` });
    } else if (error) {
      return res.status(400).json({ error: error.message });
    }
    next();
  },
  async (req, res) => {
    try {
      const pdfFile = req.files?.filePDF?.[0];
      const audioFile = req.files?.fileAudio?.[0];
      const {
        title,
        composer,
        genre,
        difficulty,
        description,
        price,
        published,
        userId,
      } = req.body;

      const sheetMusicData = {
        title,
        composer,
        genre,
        difficulty,
        description,
        price: parseFloat(price),
        published: published === "true",
        pdf_url: pdfFile?.originalname,
        sample_mp3_url: audioFile?.originalname,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        userId,
      };

      const docRef = await addDoc(
        collection(db, "sheet-music"),
        sheetMusicData
      );
      res.json({
        success: true,
        message: "Uploaded successfully",
        data: docRef.id,
      });
    } catch (error) {
      console.error("Error uploading sheet music:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  }
);

// Endpoint to update existing sheet music
app.put(
  "/api/sheet-music/update/:id",
  upload.fields([
    { name: "filePDF", maxCount: 1 },
    { name: "fileAudio", maxCount: 1 },
  ]),
  async (req, res) => {
    const { id } = req.params;
    const {
      title,
      composer,
      genre,
      difficulty,
      description,
      price,
      published,
      userId,
    } = req.body;

    try {
      const pdfFile = req.files?.filePDF?.[0];
      const audioFile = req.files?.fileAudio?.[0];

      const scoreDocRef = doc(db, "sheet-music", id);

      await updateDoc(scoreDocRef, {
        title,
        composer,
        genre,
        difficulty,
        description,
        price: parseFloat(price),
        published: published === "true",
        pdf_url: pdfFile ? pdfFile.originalname : null, // ideally upload and store URL
        sample_mp3_url: audioFile ? audioFile.originalname : null,
        updatedAt: serverTimestamp(),
        userId,
      });

      res.json({ success: true, message: "Updated successfully" });
    } catch (error) {
      console.error("Error updating sheet music:", error);
      res.status(500).json({ error: "Internal Server Error" });
    }
  }
);

// Endpoint to unpublish uploaded firestore by uid
app.delete("/api/sheet-music/unpublish/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const scoreDocRef = doc(db, "sheet-music", id);
    await updateDoc(scoreDocRef, {
      published: false,
      updatedAt: serverTimestamp(),
    });
    res.json({ success: true, message: "Deleted successfully" });
  } catch (error) {
    console.error("Error deleting sheet music:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

// Endpoint to hard delete uploaded firestore by uid
app.delete("/api/sheet-music/delete/:id", async (req, res) => {
  const { id } = req.params;
  try {
    const scoreDocRef = doc(db, "sheet-music", id);
    await deleteDoc(scoreDocRef);
    res.json({ success: true, message: "Hard deleted successfully" });
  } catch (error) {
    console.error("Error hard deleting sheet music:", error);
    res.status(500).json({ error: "Internal Server Error" });
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
