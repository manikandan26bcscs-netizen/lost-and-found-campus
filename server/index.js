import "dotenv/config";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { mkdirSync } from "node:fs";
import { rename, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import express from "express";
import multer from "multer";
import { fileTypeFromFile } from "file-type";
import rateLimit from "express-rate-limit";
import helmet from "helmet";

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectDirectory = path.resolve(serverDirectory, "..");
const databasePath = process.env.DATABASE_PATH || path.join(projectDirectory, "data", "campus-find.sqlite");
const uploadDirectory = path.join(projectDirectory, "data", "uploads");
mkdirSync(path.dirname(databasePath), { recursive: true });
mkdirSync(uploadDirectory, { recursive: true });

const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    student_id TEXT NOT NULL COLLATE NOCASE UNIQUE,
    password_hash TEXT NOT NULL,
    password_salt TEXT NOT NULL,
    account_status TEXT NOT NULL DEFAULT 'Active',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY,
    student_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    item_name TEXT NOT NULL,
    category TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('Lost', 'Found')),
    description TEXT NOT NULL,
    item_date TEXT NOT NULL,
    item_time TEXT,
    location TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'Claimed')),
    moderation_status TEXT NOT NULL DEFAULT 'Approved',
    claimed_by INTEGER REFERENCES students(id),
    photo_filename TEXT,
    photo_mime TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS reports_student_created ON reports(student_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS claim_requests (
    id INTEGER PRIMARY KEY,
    report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    requester_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    decided_at TEXT,
    decided_by INTEGER REFERENCES students(id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS claim_requests_one_approval
    ON claim_requests(report_id) WHERE status = 'Approved';
  CREATE UNIQUE INDEX IF NOT EXISTS claim_requests_one_pending_per_student
    ON claim_requests(report_id, requester_id) WHERE status = 'Pending';
  CREATE TABLE IF NOT EXISTS contact_requests (
    id INTEGER PRIMARY KEY,
    report_id INTEGER NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
    requester_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Declined')),
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE UNIQUE INDEX IF NOT EXISTS contact_requests_one_active_thread
    ON contact_requests(report_id, requester_id) WHERE status IN ('Pending', 'Accepted');
  CREATE INDEX IF NOT EXISTS contact_requests_recipient
    ON contact_requests(recipient_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS contact_messages (
    id INTEGER PRIMARY KEY,
    contact_request_id INTEGER NOT NULL REFERENCES contact_requests(id) ON DELETE CASCADE,
    sender_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS contact_messages_thread
    ON contact_messages(contact_request_id, created_at, id);
  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY,
    recipient_id INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('ClaimApproved', 'ClaimRejected', 'PossibleMatch')),
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    related_report_id INTEGER REFERENCES reports(id) ON DELETE SET NULL,
    event_key TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TEXT
  );
  CREATE INDEX IF NOT EXISTS notifications_recipient_unread
    ON notifications(recipient_id, read_at, created_at DESC);
`);
const reportColumns = new Set(database.prepare("PRAGMA table_info(reports)").all().map((column) => column.name));
const studentColumns = new Set(database.prepare("PRAGMA table_info(students)").all().map((column) => column.name));
if (!studentColumns.has("account_status")) {
  database.exec("ALTER TABLE students ADD COLUMN account_status TEXT NOT NULL DEFAULT 'Active'");
}
if (!reportColumns.has("status")) {
  database.exec("ALTER TABLE reports ADD COLUMN status TEXT NOT NULL DEFAULT 'Open'");
}
if (!reportColumns.has("claimed_by")) {
  database.exec("ALTER TABLE reports ADD COLUMN claimed_by INTEGER REFERENCES students(id)");
}
if (!reportColumns.has("moderation_status")) {
  database.exec("ALTER TABLE reports ADD COLUMN moderation_status TEXT NOT NULL DEFAULT 'Approved'");
}
database.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());

const app = express();
const port = Number(process.env.PORT || 3001);
const isProduction = process.env.NODE_ENV === "production";
const sessionDurationMs = 7 * 24 * 60 * 60 * 1000;
const sessionCookie = "campus_find_session";
const scrypt = promisify(crypto.scrypt);
const allowedCategories = new Set(["Electronics", "Books", "ID cards", "Bags", "Keys", "Accessories"]);
const allowedPhotoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const adminEmails = new Set((process.env.ADMIN_EMAILS || "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean));
const developmentOrigins = new Set([
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

app.disable("x-powered-by");
app.set("trust proxy", isProduction ? 1 : false);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      baseUri: ["'self'"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],
      imgSrc: ["'self'", "data:"],
      objectSrc: ["'none'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      connectSrc: ["'self'"],
    },
  },
}));
app.use(express.json({ limit: "10kb" }));

app.use("/api", (request, response, next) => {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(request.method)) return next();
  const isJson = request.is("application/json");
  const isMultipart = request.is("multipart/form-data");
  if (!isJson && !isMultipart) {
    return response.status(415).json({ error: "Requests must use JSON or multipart form data." });
  }

  const origin = request.get("origin");
  if (isMultipart && !origin) {
    return response.status(403).json({ error: "An origin is required for file uploads." });
  }
  if (origin) {
    const configuredOrigin = process.env.APP_ORIGIN;
    const originIsAllowed = configuredOrigin
      ? origin === configuredOrigin
      : isProduction
        ? origin === `${request.protocol}://${request.get("host")}`
        : developmentOrigins.has(origin);

    if (!originIsAllowed || request.get("sec-fetch-site") === "cross-site") {
      return response.status(403).json({ error: "Request origin is not allowed." });
    }
  }
  return next();
});

const supabaseUrl = process.env.SUPABASE_URL?.trim();
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY?.trim();
if (Boolean(supabaseUrl) !== Boolean(supabaseAnonKey)) {
  throw new Error("Set both SUPABASE_URL and SUPABASE_ANON_KEY, or leave both unset to use local demo mode.");
}
const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);
if (supabaseConfigured) {
  const { createSupabaseRouter } = await import("./supabase-api.js");
  app.use("/api", createSupabaseRouter({
    url: supabaseUrl,
    anonKey: supabaseAnonKey,
    bucket: process.env.SUPABASE_STORAGE_BUCKET || "item-photos",
    isProduction,
  }));
  console.info("Campus Find storage mode: Supabase Auth, Postgres, and private Storage.");
} else {
  app.get("/api/config", (_request, response) => response.json({ storageMode: "demo" }));
  console.info("Campus Find storage mode: local demo database. Set both Supabase env values to enable Supabase.");
}

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many attempts. Please wait a few minutes and try again." },
});
const reportRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many reports. Please wait a few minutes and try again." },
});
const claimRequestRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many claim requests. Please wait a few minutes and try again." },
});
const contactRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many contact actions. Please wait a few minutes and try again." },
});
const profileRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many profile updates. Please wait a few minutes and try again." },
});
const reportUpload = multer({
  storage: multer.diskStorage({
    destination: uploadDirectory,
    filename: (_request, _file, callback) => callback(null, `${crypto.randomUUID()}.upload`),
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!allowedPhotoTypes.has(file.mimetype)) {
      callback(new Error("Upload a JPG, PNG, or WebP photo."));
      return;
    }
    callback(null, true);
  },
});

function parseUpload(request, response, next) {
  reportUpload.single("photo")(request, response, (error) => {
    if (!error) return next();
    const status = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    return response.status(status).json({
      error: status === 413 ? "Photos must be 5 MB or smaller." : error.message,
    });
  });
}

function publicStudent(student) {
  return {
    id: student.id,
    name: student.name,
    email: student.email,
    studentId: student.student_id,
    isAdmin: adminEmails.has(student.email.toLowerCase()),
  };
}

function readCookie(request, name) {
  const cookieHeader = request.headers.cookie || "";
  const cookie = cookieHeader.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : "";
}

function sessionHash(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function setSessionCookie(response, token) {
  const attributes = [
    `${sessionCookie}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${Math.floor(sessionDurationMs / 1000)}`,
  ];
  if (isProduction) attributes.push("Secure");
  response.setHeader("Set-Cookie", attributes.join("; "));
}

function clearSessionCookie(response) {
  const attributes = [
    `${sessionCookie}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
  ];
  if (isProduction) attributes.push("Secure");
  response.setHeader("Set-Cookie", attributes.join("; "));
}

function createSession(studentId, response) {
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = Date.now() + sessionDurationMs;
  database.prepare("INSERT INTO sessions (token_hash, student_id, expires_at) VALUES (?, ?, ?)")
    .run(sessionHash(token), studentId, expiresAt);
  setSessionCookie(response, token);
}

function findStudentSession(token) {
  if (!token) return null;
  return database.prepare(`
    SELECT students.id, students.name, students.email, students.student_id, students.account_status
    FROM sessions
    JOIN students ON students.id = sessions.student_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(sessionHash(token), Date.now());
}

function requireStudent(request, response, next) {
  const session = findStudentSession(readCookie(request, sessionCookie));
  if (!session) {
    return response.status(401).json({ error: "Please sign in to continue." });
  }
  if (session.account_status !== "Active") {
    return response.status(403).json({ error: "Your account is currently disabled. Contact a campus administrator." });
  }
  request.student = publicStudent(session);
  return next();
}

function requireAdmin(request, response, next) {
  if (!request.student?.isAdmin) {
    return response.status(403).json({ error: "Administrator access is required." });
  }
  return next();
}

function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validDate(value) {
  return typeof value === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function validTime(value) {
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [hours, minutes] = value.split(":").map(Number);
  return hours < 24 && minutes < 60;
}

function publicReport(report) {
  return {
    id: report.id,
    itemName: report.item_name,
    category: report.category,
    type: report.type,
    description: report.description,
    itemDate: report.item_date,
    itemTime: report.item_time,
    location: report.location,
    status: report.status || "Open",
    moderationStatus: report.moderation_status || "Approved",
    photoUrl: report.photo_filename ? `/api/reports/${report.id}/photo` : null,
    createdAt: report.created_at,
  };
}

function findClaimRequest(claimId) {
  return database.prepare(`
    SELECT claim_requests.id, claim_requests.report_id, claim_requests.requester_id,
      claim_requests.status, claim_requests.message, claim_requests.created_at,
      claim_requests.decided_at, reports.item_name, reports.type AS item_type,
      reports.status AS item_status, reports.student_id AS reporter_id,
      requester.name AS requester_name, reporter.name AS reporter_name
    FROM claim_requests
    JOIN reports ON reports.id = claim_requests.report_id
    JOIN students AS requester ON requester.id = claim_requests.requester_id
    JOIN students AS reporter ON reporter.id = reports.student_id
    WHERE claim_requests.id = ?
  `).get(claimId);
}

function publicClaim(claim, student) {
  return {
    id: claim.id,
    reportId: claim.report_id,
    itemName: claim.item_name,
    itemType: claim.item_type,
    itemStatus: claim.item_status,
    requesterName: claim.requester_name,
    reporterName: claim.reporter_name,
    message: claim.message,
    status: claim.status,
    createdAt: claim.created_at,
    decidedAt: claim.decided_at,
    isMyRequest: claim.requester_id === student.id,
    canDecide: student.isAdmin || claim.reporter_id === student.id,
  };
}

function findContactRequest(contactId) {
  return database.prepare(`
    SELECT contact_requests.id, contact_requests.report_id, contact_requests.requester_id,
      contact_requests.recipient_id, contact_requests.status, contact_requests.message,
      contact_requests.created_at, contact_requests.updated_at,
      reports.item_name, reports.type AS item_type, reports.status AS item_status,
      requester.name AS requester_name, recipient.name AS recipient_name
    FROM contact_requests
    JOIN reports ON reports.id = contact_requests.report_id
    JOIN students AS requester ON requester.id = contact_requests.requester_id
    JOIN students AS recipient ON recipient.id = contact_requests.recipient_id
    WHERE contact_requests.id = ?
  `).get(contactId);
}

function publicContactRequest(contactRequest, student) {
  return {
    id: contactRequest.id,
    reportId: contactRequest.report_id,
    itemName: contactRequest.item_name,
    itemType: contactRequest.item_type,
    itemStatus: contactRequest.item_status,
    requesterName: contactRequest.requester_name,
    recipientName: contactRequest.recipient_name,
    message: contactRequest.message,
    status: contactRequest.status,
    createdAt: contactRequest.created_at,
    updatedAt: contactRequest.updated_at,
    isOutgoing: contactRequest.requester_id === student.id,
    canDecide: contactRequest.recipient_id === student.id && contactRequest.status === "Pending",
  };
}

function addNotification({ recipientId, type, title, message, relatedReportId, eventKey }) {
  database.prepare(`
    INSERT OR IGNORE INTO notifications (
      recipient_id, type, title, message, related_report_id, event_key
    ) VALUES (?, ?, ?, ?, ?, ?)
  `).run(recipientId, type, title, message, relatedReportId || null, eventKey);
}

const matchIgnoredWords = new Set(["and", "for", "from", "item", "lost", "near", "the", "with", "found", "campus", "building", "hall"]);
function matchingWords(value) {
  return new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !matchIgnoredWords.has(word)));
}

function findPossibleMatches(reportId) {
  const report = database.prepare(`
    SELECT id, student_id, item_name, category, type, location, moderation_status
    FROM reports WHERE id = ?
  `).get(reportId);
  if (!report || report.moderation_status !== "Approved") return;
  const counterpartType = report.type === "Lost" ? "Found" : "Lost";
  const candidates = database.prepare(`
    SELECT id, student_id, item_name, category, type, location FROM reports
    WHERE type = ? AND status = 'Open' AND moderation_status = 'Approved' AND id != ?
  `).all(counterpartType, report.id);
  for (const candidate of candidates) {
    if (candidate.student_id === report.student_id || candidate.category !== report.category) continue;
    const nameTokens = matchingWords(report.item_name);
    const candidateNameTokens = matchingWords(candidate.item_name);
    const locationTokens = matchingWords(report.location);
    const candidateLocationTokens = matchingWords(candidate.location);
    const namesOverlap = [...nameTokens].some((word) => candidateNameTokens.has(word));
    const locationsOverlap = [...locationTokens].some((word) => candidateLocationTokens.has(word));
    if (!namesOverlap && !locationsOverlap) continue;

    const lostReport = report.type === "Lost" ? report : candidate;
    const foundReport = report.type === "Found" ? report : candidate;
    addNotification({
      recipientId: lostReport.student_id,
      type: "PossibleMatch",
      title: "A possible match was found",
      message: `A found ${foundReport.category.toLowerCase()} may match your lost report: ${foundReport.item_name} at ${foundReport.location}.`,
      relatedReportId: foundReport.id,
      eventKey: `match:${lostReport.id}:${foundReport.id}`,
    });
  }
}

async function removeUpload(filePath) {
  if (!filePath) return;
  try {
    await unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function hashPassword(password, salt = crypto.randomBytes(16)) {
  const derivedKey = await scrypt(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 1,
    maxmem: 128 * 1024 * 1024,
  });
  return { salt, hash: derivedKey };
}

app.post("/api/auth/register", authRateLimit, async (request, response) => {
  const { name, email, studentId, password, passwordConfirmation } = request.body || {};
  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  const cleanStudentId = typeof studentId === "string" ? studentId.trim() : "";

  if (cleanName.length < 2 || cleanName.length > 80) {
    return response.status(400).json({ error: "Enter a name between 2 and 80 characters." });
  }
  if (!validEmail(cleanEmail)) {
    return response.status(400).json({ error: "Enter a valid college email address." });
  }
  if (cleanStudentId.length < 2 || cleanStudentId.length > 40) {
    return response.status(400).json({ error: "Enter a student ID between 2 and 40 characters." });
  }
  if (typeof password !== "string" || password.length < 10 || password.length > 128) {
    return response.status(400).json({ error: "Your password must be between 10 and 128 characters." });
  }
  if (password !== passwordConfirmation) {
    return response.status(400).json({ error: "The passwords do not match." });
  }

  const { hash, salt } = await hashPassword(password);
  try {
    const result = database.prepare(`
      INSERT INTO students (name, email, student_id, password_hash, password_salt)
      VALUES (?, ?, ?, ?, ?)
    `).run(cleanName, cleanEmail, cleanStudentId, hash.toString("base64url"), salt.toString("base64url"));
    const student = { id: Number(result.lastInsertRowid), name: cleanName, email: cleanEmail, student_id: cleanStudentId };
    createSession(student.id, response);
    return response.status(201).json({ student: publicStudent(student) });
  } catch (error) {
    if (/UNIQUE constraint failed: students\.(email|student_id)/.test(error.message)) {
      return response.status(409).json({ error: "That college email or student ID is already registered." });
    }
    throw error;
  }
});

app.post("/api/auth/login", authRateLimit, async (request, response) => {
  const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
  const password = typeof request.body?.password === "string" ? request.body.password : "";
  const student = database.prepare("SELECT * FROM students WHERE email = ?").get(email);

  if (!student || password.length > 128) {
    await hashPassword(password.slice(0, 128), Buffer.alloc(16));
    return response.status(401).json({ error: "Email or password is incorrect." });
  }

  const salt = Buffer.from(student.password_salt, "base64url");
  const { hash } = await hashPassword(password, salt);
  const savedHash = Buffer.from(student.password_hash, "base64url");
  if (hash.length !== savedHash.length || !crypto.timingSafeEqual(hash, savedHash)) {
    return response.status(401).json({ error: "Email or password is incorrect." });
  }
  if (student.account_status !== "Active") {
    return response.status(403).json({ error: "Your account is currently disabled. Contact a campus administrator." });
  }

  createSession(student.id, response);
  return response.json({ student: publicStudent(student) });
});

app.get("/api/session", (request, response) => {
  const session = findStudentSession(readCookie(request, sessionCookie));
  if (!session || session.account_status !== "Active") return response.json({ student: null });
  return response.json({ student: publicStudent(session) });
});

app.get("/api/dashboard", requireStudent, (request, response) => {
  response.json({ student: request.student });
});

app.patch("/api/profile", requireStudent, profileRateLimit, (request, response) => {
  const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
  const studentId = typeof request.body?.studentId === "string" ? request.body.studentId.trim() : "";
  if (name.length < 2 || name.length > 80) {
    return response.status(400).json({ error: "Enter a name between 2 and 80 characters." });
  }
  if (studentId.length < 2 || studentId.length > 40) {
    return response.status(400).json({ error: "Enter a student ID between 2 and 40 characters." });
  }
  try {
    database.prepare("UPDATE students SET name = ?, student_id = ? WHERE id = ?")
      .run(name, studentId, request.student.id);
    const updatedStudent = database.prepare(`
      SELECT id, name, email, student_id FROM students WHERE id = ?
    `).get(request.student.id);
    return response.json({ student: publicStudent(updatedStudent) });
  } catch (error) {
    if (/UNIQUE constraint failed: students\.student_id/.test(error.message)) {
      return response.status(409).json({ error: "That student ID is already in use." });
    }
    throw error;
  }
});

app.get("/api/admin/overview", requireStudent, requireAdmin, (request, response) => {
  const reportRows = database.prepare(`
    SELECT reports.id, reports.item_name, reports.category, reports.type, reports.description,
      reports.item_date, reports.item_time, reports.location, reports.status,
      reports.moderation_status, reports.photo_filename, reports.created_at,
      students.name AS student_name
    FROM reports
    JOIN students ON students.id = reports.student_id
    ORDER BY reports.created_at DESC, reports.id DESC
  `).all();
  const students = database.prepare(`
    SELECT id, name, email, student_id, account_status, created_at
    FROM students ORDER BY created_at DESC, id DESC
  `).all().map((student) => ({
    id: student.id,
    name: student.name,
    email: student.email,
    studentId: student.student_id,
    accountStatus: student.account_status,
    createdAt: student.created_at,
    isAdmin: adminEmails.has(student.email.toLowerCase()),
  }));
  const reportStats = database.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN type = 'Lost' THEN 1 ELSE 0 END) AS lost,
      SUM(CASE WHEN type = 'Found' THEN 1 ELSE 0 END) AS found,
      SUM(CASE WHEN moderation_status = 'Rejected' THEN 1 ELSE 0 END) AS rejected,
      SUM(CASE WHEN status = 'Claimed' THEN 1 ELSE 0 END) AS claimed
    FROM reports
  `).get();
  const claimStats = database.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END) AS approved,
      SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END) AS rejected
    FROM claim_requests
  `).get();
  const activeStudents = students.filter((student) => student.accountStatus === "Active").length;
  response.json({
    statistics: {
      reports: Number(reportStats.total),
      lostReports: Number(reportStats.lost || 0),
      foundReports: Number(reportStats.found || 0),
      claimedReports: Number(reportStats.claimed || 0),
      rejectedReports: Number(reportStats.rejected || 0),
      students: students.length,
      activeStudents,
      disabledStudents: students.length - activeStudents,
      claimRequests: Number(claimStats.total),
      pendingClaims: Number(claimStats.pending || 0),
      approvedClaims: Number(claimStats.approved || 0),
      rejectedClaims: Number(claimStats.rejected || 0),
    },
    reports: reportRows.map((report) => ({
      ...publicReport(report),
      studentName: report.student_name,
    })),
    students,
  });
});

app.patch("/api/admin/reports/:reportId/moderation", requireStudent, requireAdmin, (request, response) => {
  const reportId = Number(request.params.reportId);
  const moderationStatus = request.body?.status;
  if (!Number.isSafeInteger(reportId)) return response.status(404).json({ error: "Report not found." });
  if (moderationStatus !== "Approved" && moderationStatus !== "Rejected") {
    return response.status(400).json({ error: "Choose approve or reject for this report." });
  }
  const report = database.prepare("SELECT id, item_name FROM reports WHERE id = ?").get(reportId);
  if (!report) return response.status(404).json({ error: "Report not found." });

  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("UPDATE reports SET moderation_status = ? WHERE id = ?")
      .run(moderationStatus, reportId);
    if (moderationStatus === "Rejected") {
      const pendingClaims = database.prepare(`
        SELECT id, requester_id FROM claim_requests
        WHERE report_id = ? AND status = 'Pending'
      `).all(reportId);
      database.prepare(`
        UPDATE claim_requests
        SET status = 'Rejected', decided_at = CURRENT_TIMESTAMP, decided_by = ?
        WHERE report_id = ? AND status = 'Pending'
      `).run(request.student.id, reportId);
      for (const claim of pendingClaims) {
        addNotification({
          recipientId: claim.requester_id,
          type: "ClaimRejected",
          title: "Claim request closed",
          message: `Your claim request for ${report.item_name} was closed because the listing was removed by an administrator.`,
          relatedReportId: reportId,
          eventKey: `claim:${claim.id}:Rejected`,
        });
      }
      database.prepare(`
        UPDATE contact_requests SET status = 'Declined', updated_at = CURRENT_TIMESTAMP
        WHERE report_id = ? AND status = 'Pending'
      `).run(reportId);
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  response.json({ status: moderationStatus });
});

app.delete("/api/admin/reports/:reportId", requireStudent, requireAdmin, async (request, response) => {
  const reportId = Number(request.params.reportId);
  if (!Number.isSafeInteger(reportId)) return response.status(404).json({ error: "Report not found." });
  const report = database.prepare("SELECT id, item_name, photo_filename FROM reports WHERE id = ?").get(reportId);
  if (!report) return response.status(404).json({ error: "Report not found." });

  database.exec("BEGIN IMMEDIATE");
  try {
    const pendingClaims = database.prepare(`
      SELECT id, requester_id FROM claim_requests
      WHERE report_id = ? AND status = 'Pending'
    `).all(reportId);
    for (const claim of pendingClaims) {
      addNotification({
        recipientId: claim.requester_id,
        type: "ClaimRejected",
        title: "Claim request closed",
        message: `Your claim request for ${report.item_name} was closed because the listing was deleted by an administrator.`,
        relatedReportId: reportId,
        eventKey: `claim:${claim.id}:Rejected`,
      });
    }
    const deleted = database.prepare("DELETE FROM reports WHERE id = ?").run(reportId);
    if (Number(deleted.changes) !== 1) {
      database.exec("ROLLBACK");
      return response.status(404).json({ error: "Report not found." });
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  if (report.photo_filename) await removeUpload(path.join(uploadDirectory, report.photo_filename));
  response.status(204).end();
});

app.patch("/api/admin/students/:studentId/status", requireStudent, requireAdmin, (request, response) => {
  const studentId = Number(request.params.studentId);
  const accountStatus = request.body?.status;
  if (!Number.isSafeInteger(studentId)) return response.status(404).json({ error: "Student account not found." });
  if (accountStatus !== "Active" && accountStatus !== "Disabled") {
    return response.status(400).json({ error: "Choose activate or disable for this student account." });
  }
  const student = database.prepare("SELECT id, email FROM students WHERE id = ?").get(studentId);
  if (!student) return response.status(404).json({ error: "Student account not found." });
  if (student.id === request.student.id) {
    return response.status(409).json({ error: "You can't disable your own administrator account." });
  }
  if (adminEmails.has(student.email.toLowerCase())) {
    return response.status(403).json({ error: "Administrator accounts can't be changed from this dashboard." });
  }
  database.prepare("UPDATE students SET account_status = ? WHERE id = ?").run(accountStatus, studentId);
  if (accountStatus === "Disabled") {
    database.prepare("DELETE FROM sessions WHERE student_id = ?").run(studentId);
  }
  response.json({ studentId, accountStatus });
});

app.get("/api/reports", requireStudent, (request, response) => {
  const reports = database.prepare(`
    SELECT id, item_name, category, type, description, item_date, item_time, location,
      status, moderation_status, photo_filename, created_at
    FROM reports
    WHERE student_id = ?
    ORDER BY created_at DESC, id DESC
  `).all(request.student.id);
  response.json({ reports: reports.map(publicReport) });
});

app.get("/api/claims", requireStudent, (request, response) => {
  const claims = database.prepare(`
    SELECT claim_requests.id, claim_requests.report_id, claim_requests.requester_id,
      claim_requests.status, claim_requests.message, claim_requests.created_at,
      claim_requests.decided_at, reports.item_name, reports.type AS item_type,
      reports.status AS item_status, reports.student_id AS reporter_id,
      requester.name AS requester_name, reporter.name AS reporter_name
    FROM claim_requests
    JOIN reports ON reports.id = claim_requests.report_id
    JOIN students AS requester ON requester.id = claim_requests.requester_id
    JOIN students AS reporter ON reporter.id = reports.student_id
    WHERE claim_requests.requester_id = ?
      OR reports.student_id = ?
      OR ? = 1
    ORDER BY claim_requests.created_at DESC, claim_requests.id DESC
  `).all(request.student.id, request.student.id, request.student.isAdmin ? 1 : 0);
  response.json({ claims: claims.map((claim) => publicClaim(claim, request.student)) });
});

app.get("/api/community/reports", requireStudent, (request, response) => {
  const reports = database.prepare(`
    SELECT reports.id, reports.item_name, reports.category, reports.type, reports.description,
      reports.item_date, reports.item_time, reports.location, reports.status, reports.photo_filename,
      reports.created_at, students.name AS student_name
    FROM reports
    JOIN students ON students.id = reports.student_id
    WHERE reports.moderation_status = 'Approved'
    ORDER BY reports.created_at DESC, reports.id DESC
    LIMIT 100
  `).all();
  response.json({
    reports: reports.map((report) => ({
      ...publicReport(report),
      studentName: report.student_name,
    })),
  });
});

app.post("/api/reports", requireStudent, reportRateLimit, parseUpload, async (request, response) => {
  const { itemName, category, type, description, itemDate, itemTime, location } = request.body || {};
  const cleanItemName = typeof itemName === "string" ? itemName.trim() : "";
  const cleanDescription = typeof description === "string" ? description.trim() : "";
  const cleanLocation = typeof location === "string" ? location.trim() : "";
  const cleanTime = typeof itemTime === "string" ? itemTime.trim() : "";

  if (cleanItemName.length < 2 || cleanItemName.length > 70) {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Item name must be between 2 and 70 characters." });
  }
  if (!allowedCategories.has(category)) {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Choose a valid item category." });
  }
  if (type !== "Lost" && type !== "Found") {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Choose whether the item was lost or found." });
  }
  if (cleanDescription.length < 5 || cleanDescription.length > 1000) {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Description must be between 5 and 1,000 characters." });
  }
  const invalidTime = type === "Lost" ? !validTime(cleanTime) : cleanTime !== "" && !validTime(cleanTime);
  if (!validDate(itemDate) || invalidTime) {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Enter a valid date and time." });
  }
  if (cleanLocation.length < 2 || cleanLocation.length > 120) {
    await removeUpload(request.file?.path);
    return response.status(400).json({ error: "Campus location must be between 2 and 120 characters." });
  }

  let photoFilename = null;
  let photoMime = null;
  if (request.file) {
    const detectedType = await fileTypeFromFile(request.file.path);
    if (!detectedType || !allowedPhotoTypes.has(detectedType.mime)) {
      await removeUpload(request.file.path);
      return response.status(400).json({ error: "That file is not a supported image. Upload a JPG, PNG, or WebP photo." });
    }
    photoFilename = `${crypto.randomUUID()}.${detectedType.ext}`;
    photoMime = detectedType.mime;
    await rename(request.file.path, path.join(uploadDirectory, photoFilename));
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const result = database.prepare(`
      INSERT INTO reports (
        student_id, item_name, category, type, description, item_date, item_time, location,
        photo_filename, photo_mime
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      request.student.id,
      cleanItemName,
      category,
      type,
      cleanDescription,
      itemDate,
      cleanTime || null,
      cleanLocation,
      photoFilename,
      photoMime,
    );
    const reportId = Number(result.lastInsertRowid);
    findPossibleMatches(reportId);
    const report = database.prepare(`
      SELECT id, item_name, category, type, description, item_date, item_time, location,
        status, moderation_status, photo_filename, created_at
      FROM reports WHERE id = ? AND student_id = ?
    `).get(reportId, request.student.id);
    database.exec("COMMIT");
    return response.status(201).json({ report: publicReport(report) });
  } catch (error) {
    database.exec("ROLLBACK");
    if (photoFilename) await removeUpload(path.join(uploadDirectory, photoFilename));
    throw error;
  }
});

app.post("/api/reports/:reportId/claims", requireStudent, claimRequestRateLimit, (request, response) => {
  const reportId = Number(request.params.reportId);
  if (!Number.isSafeInteger(reportId)) return response.status(404).json({ error: "Item not found." });

  const report = database.prepare("SELECT id, student_id, type, status, moderation_status FROM reports WHERE id = ?").get(reportId);
  if (!report) return response.status(404).json({ error: "Item not found." });
  if (report.type !== "Found") {
    return response.status(409).json({ error: "Claim requests are only available for found items." });
  }
  if (report.student_id === request.student.id) {
    return response.status(403).json({ error: "You can't request your own found item." });
  }
  if (report.status !== "Open") {
    return response.status(409).json({ error: "This item is no longer available to claim." });
  }
  if (report.moderation_status !== "Approved") {
    return response.status(409).json({ error: "This item is not available for claims." });
  }
  const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
  if (message.length < 10 || message.length > 500) {
    return response.status(400).json({ error: "Add a message between 10 and 500 characters to support your claim." });
  }

  try {
    const result = database.prepare(`
      INSERT INTO claim_requests (report_id, requester_id, message)
      VALUES (?, ?, ?)
    `).run(reportId, request.student.id, message);
    const claim = findClaimRequest(Number(result.lastInsertRowid));
    return response.status(201).json({ claimRequest: publicClaim(claim, request.student) });
  } catch (error) {
    if (/UNIQUE constraint failed: claim_requests\.report_id, claim_requests\.requester_id/.test(error.message)) {
      return response.status(409).json({ error: "You already have a pending request for this item." });
    }
    throw error;
  }
});

app.post("/api/claims/:claimId/decision", requireStudent, (request, response) => {
  const claimId = Number(request.params.claimId);
  const decision = request.body?.decision;
  if (!Number.isSafeInteger(claimId)) return response.status(404).json({ error: "Claim request not found." });
  if (decision !== "Approved" && decision !== "Rejected") {
    return response.status(400).json({ error: "Choose approve or reject for this claim request." });
  }

  const currentClaim = findClaimRequest(claimId);
  if (!currentClaim) return response.status(404).json({ error: "Claim request not found." });
  if (!request.student.isAdmin && currentClaim.reporter_id !== request.student.id) {
    return response.status(403).json({ error: "Only the item reporter or an authorized administrator can review this request." });
  }
  if (currentClaim.status !== "Pending") {
    return response.status(409).json({ error: "This claim request has already been reviewed." });
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const lockedClaim = findClaimRequest(claimId);
    if (!lockedClaim || lockedClaim.status !== "Pending") {
      database.exec("ROLLBACK");
      return response.status(409).json({ error: "This claim request has already been reviewed." });
    }

    if (decision === "Approved") {
      const reportUpdate = database.prepare(`
        UPDATE reports SET status = 'Claimed', claimed_by = ?
        WHERE id = ? AND type = 'Found' AND status = 'Open'
      `).run(lockedClaim.requester_id, lockedClaim.report_id);
      if (Number(reportUpdate.changes) !== 1) {
        database.exec("ROLLBACK");
        return response.status(409).json({ error: "This item has already been claimed." });
      }
    }

    database.prepare(`
      UPDATE claim_requests
      SET status = ?, decided_at = CURRENT_TIMESTAMP, decided_by = ?
      WHERE id = ? AND status = 'Pending'
    `).run(decision, request.student.id, claimId);

    if (decision === "Approved") {
      const siblingClaims = database.prepare(`
        SELECT id, requester_id FROM claim_requests
        WHERE report_id = ? AND id != ? AND status = 'Pending'
      `).all(lockedClaim.report_id, claimId);
      database.prepare(`
        UPDATE claim_requests
        SET status = 'Rejected', decided_at = CURRENT_TIMESTAMP, decided_by = ?
        WHERE report_id = ? AND id != ? AND status = 'Pending'
      `).run(request.student.id, lockedClaim.report_id, claimId);
      for (const sibling of siblingClaims) {
        addNotification({
          recipientId: sibling.requester_id,
          type: "ClaimRejected",
          title: "Claim request closed",
          message: `Your claim request for ${lockedClaim.item_name} was closed because another claim was approved.`,
          relatedReportId: lockedClaim.report_id,
          eventKey: `claim:${sibling.id}:Rejected`,
        });
      }
    }
    const outcome = decision === "Approved" ? "approved" : "rejected";
    addNotification({
      recipientId: lockedClaim.requester_id,
      type: decision === "Approved" ? "ClaimApproved" : "ClaimRejected",
      title: `Claim ${outcome}`,
      message: `Your claim request for ${lockedClaim.item_name} was ${outcome}.`,
      relatedReportId: lockedClaim.report_id,
      eventKey: `claim:${claimId}:${decision}`,
    });
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  const updatedClaim = findClaimRequest(claimId);
  return response.json({ claimRequest: publicClaim(updatedClaim, request.student) });
});

app.get("/api/notifications", requireStudent, (request, response) => {
  const notifications = database.prepare(`
    SELECT id, type, title, message, related_report_id, created_at, read_at
    FROM notifications
    WHERE recipient_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 50
  `).all(request.student.id);
  const unreadCount = database.prepare(`
    SELECT COUNT(*) AS count FROM notifications WHERE recipient_id = ? AND read_at IS NULL
  `).get(request.student.id).count;
  response.json({
    unreadCount,
    notifications: notifications.map((notification) => ({
      id: notification.id,
      type: notification.type,
      title: notification.title,
      message: notification.message,
      reportId: notification.related_report_id,
      createdAt: notification.created_at,
      readAt: notification.read_at,
    })),
  });
});

app.post("/api/notifications/read-all", requireStudent, (request, response) => {
  database.prepare(`
    UPDATE notifications SET read_at = CURRENT_TIMESTAMP
    WHERE recipient_id = ? AND read_at IS NULL
  `).run(request.student.id);
  response.status(204).end();
});

app.patch("/api/notifications/:notificationId/read", requireStudent, (request, response) => {
  const notificationId = Number(request.params.notificationId);
  if (!Number.isSafeInteger(notificationId)) return response.status(404).json({ error: "Notification not found." });
  const result = database.prepare(`
    UPDATE notifications SET read_at = CURRENT_TIMESTAMP
    WHERE id = ? AND recipient_id = ? AND read_at IS NULL
  `).run(notificationId, request.student.id);
  if (Number(result.changes) === 0) {
    const notification = database.prepare("SELECT id FROM notifications WHERE id = ? AND recipient_id = ?")
      .get(notificationId, request.student.id);
    if (!notification) return response.status(404).json({ error: "Notification not found." });
  }
  response.status(204).end();
});

app.get("/api/contacts", requireStudent, (request, response) => {
  const contacts = database.prepare(`
    SELECT contact_requests.id, contact_requests.report_id, contact_requests.requester_id,
      contact_requests.recipient_id, contact_requests.status, contact_requests.message,
      contact_requests.created_at, contact_requests.updated_at,
      reports.item_name, reports.type AS item_type, reports.status AS item_status,
      requester.name AS requester_name, recipient.name AS recipient_name
    FROM contact_requests
    JOIN reports ON reports.id = contact_requests.report_id
    JOIN students AS requester ON requester.id = contact_requests.requester_id
    JOIN students AS recipient ON recipient.id = contact_requests.recipient_id
    WHERE contact_requests.requester_id = ? OR contact_requests.recipient_id = ?
    ORDER BY contact_requests.updated_at DESC, contact_requests.id DESC
    LIMIT 100
  `).all(request.student.id, request.student.id);
  response.json({ contacts: contacts.map((contact) => publicContactRequest(contact, request.student)) });
});

app.post("/api/reports/:reportId/contact-requests", requireStudent, contactRateLimit, (request, response) => {
  const reportId = Number(request.params.reportId);
  if (!Number.isSafeInteger(reportId)) return response.status(404).json({ error: "Item not found." });
  const report = database.prepare("SELECT id, student_id, item_name, type, status, moderation_status FROM reports WHERE id = ?").get(reportId);
  if (!report) return response.status(404).json({ error: "Item not found." });
  if (report.student_id === request.student.id) {
    return response.status(403).json({ error: "You can't contact yourself about your own item." });
  }
  if (report.status !== "Open") {
    return response.status(409).json({ error: "This item is no longer open for contact requests." });
  }
  if (report.moderation_status !== "Approved") {
    return response.status(409).json({ error: "This report is not available for contact requests." });
  }
  const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
  if (message.length < 10 || message.length > 500) {
    return response.status(400).json({ error: "Write a message between 10 and 500 characters." });
  }
  try {
    const result = database.prepare(`
      INSERT INTO contact_requests (report_id, requester_id, recipient_id, message)
      VALUES (?, ?, ?, ?)
    `).run(reportId, request.student.id, report.student_id, message);
    const contactId = Number(result.lastInsertRowid);
    const insertOpeningMessage = database.prepare(`
      INSERT INTO contact_messages (contact_request_id, sender_id, message)
      VALUES (?, ?, ?)
    `);
    insertOpeningMessage.run(contactId, request.student.id, message);
    return response.status(201).json({
      contactRequest: publicContactRequest(findContactRequest(contactId), request.student),
    });
  } catch (error) {
    if (/UNIQUE constraint failed: contact_requests\.report_id, contact_requests\.requester_id/.test(error.message)) {
      return response.status(409).json({ error: "You already have an active contact request for this item." });
    }
    throw error;
  }
});

app.post("/api/contacts/:contactId/decision", requireStudent, contactRateLimit, (request, response) => {
  const contactId = Number(request.params.contactId);
  const decision = request.body?.decision;
  if (!Number.isSafeInteger(contactId)) return response.status(404).json({ error: "Contact request not found." });
  if (decision !== "Accepted" && decision !== "Declined") {
    return response.status(400).json({ error: "Choose accept or decline for this contact request." });
  }
  const currentContact = findContactRequest(contactId);
  if (!currentContact) return response.status(404).json({ error: "Contact request not found." });
  if (currentContact.recipient_id !== request.student.id) {
    return response.status(403).json({ error: "Only the item reporter can respond to this contact request." });
  }
  if (currentContact.status !== "Pending") {
    return response.status(409).json({ error: "This contact request has already been answered." });
  }

  database.exec("BEGIN IMMEDIATE");
  try {
    const updated = database.prepare(`
      UPDATE contact_requests SET status = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND recipient_id = ? AND status = 'Pending'
    `).run(decision, contactId, request.student.id);
    if (Number(updated.changes) !== 1) {
      database.exec("ROLLBACK");
      return response.status(409).json({ error: "This contact request has already been answered." });
    }
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return response.json({ contactRequest: publicContactRequest(findContactRequest(contactId), request.student) });
});

app.get("/api/contacts/:contactId/messages", requireStudent, (request, response) => {
  const contactId = Number(request.params.contactId);
  if (!Number.isSafeInteger(contactId)) return response.status(404).json({ error: "Conversation not found." });
  const contact = findContactRequest(contactId);
  if (!contact) return response.status(404).json({ error: "Conversation not found." });
  if (contact.requester_id !== request.student.id && contact.recipient_id !== request.student.id) {
    return response.status(403).json({ error: "You don't have access to this conversation." });
  }
  if (contact.status !== "Accepted") {
    return response.status(409).json({ error: "Messages are available after the reporter accepts the request." });
  }
  const messages = database.prepare(`
    SELECT contact_messages.id, contact_messages.sender_id, contact_messages.message,
      contact_messages.created_at, students.name AS sender_name
    FROM contact_messages
    JOIN students ON students.id = contact_messages.sender_id
    WHERE contact_messages.contact_request_id = ?
    ORDER BY contact_messages.created_at, contact_messages.id
  `).all(contactId);
  response.json({
    messages: messages.map((message) => ({
      id: message.id,
      senderName: message.sender_name,
      message: message.message,
      createdAt: message.created_at,
      isMine: message.sender_id === request.student.id,
    })),
  });
});

app.post("/api/contacts/:contactId/messages", requireStudent, contactRateLimit, (request, response) => {
  const contactId = Number(request.params.contactId);
  if (!Number.isSafeInteger(contactId)) return response.status(404).json({ error: "Conversation not found." });
  const contact = findContactRequest(contactId);
  if (!contact) return response.status(404).json({ error: "Conversation not found." });
  if (contact.requester_id !== request.student.id && contact.recipient_id !== request.student.id) {
    return response.status(403).json({ error: "You don't have access to this conversation." });
  }
  if (contact.status !== "Accepted") {
    return response.status(409).json({ error: "Messages are available after the reporter accepts the request." });
  }
  const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
  if (message.length < 1 || message.length > 1000) {
    return response.status(400).json({ error: "Messages must be between 1 and 1,000 characters." });
  }
  const result = database.prepare(`
    INSERT INTO contact_messages (contact_request_id, sender_id, message)
    VALUES (?, ?, ?)
  `).run(contactId, request.student.id, message);
  database.prepare("UPDATE contact_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(contactId);
  const savedMessage = database.prepare(`
    SELECT contact_messages.id, contact_messages.sender_id, contact_messages.message,
      contact_messages.created_at, students.name AS sender_name
    FROM contact_messages JOIN students ON students.id = contact_messages.sender_id
    WHERE contact_messages.id = ?
  `).get(Number(result.lastInsertRowid));
  response.status(201).json({
    message: {
      id: savedMessage.id,
      senderName: savedMessage.sender_name,
      message: savedMessage.message,
      createdAt: savedMessage.created_at,
      isMine: savedMessage.sender_id === request.student.id,
    },
  });
});

app.get("/api/reports/:reportId/photo", requireStudent, (request, response, next) => {
  const reportId = Number(request.params.reportId);
  if (!Number.isSafeInteger(reportId)) return response.status(404).json({ error: "Photo not found." });
  const report = database.prepare(`
    SELECT photo_filename, photo_mime
    FROM reports WHERE id = ?
  `).get(reportId);
  if (!report?.photo_filename) return response.status(404).json({ error: "Photo not found." });
  response.setHeader("Content-Type", report.photo_mime);
  response.setHeader("Cache-Control", "private, max-age=3600");
  response.setHeader("X-Content-Type-Options", "nosniff");
  return response.sendFile(path.join(uploadDirectory, report.photo_filename), (error) => {
    if (error && !response.headersSent) next(error);
  });
});

app.post("/api/auth/logout", (request, response) => {
  const token = readCookie(request, sessionCookie);
  if (token) {
    database.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sessionHash(token));
  }
  clearSessionCookie(response);
  response.status(204).end();
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "API endpoint not found." });
});

if (isProduction) {
  const distributionDirectory = path.join(projectDirectory, "dist");
  app.use(express.static(distributionDirectory, { index: false }));
  app.use((request, response, next) => {
    if (request.method !== "GET" || request.path.startsWith("/api/")) return next();
    return response.sendFile(path.join(distributionDirectory, "index.html"));
  });
}

app.use((error, _request, response, _next) => {
  console.error("Campus Find server error:", error);
  if (response.headersSent) return;
  response.status(500).json({ error: "Something went wrong. Please try again." });
});

app.listen(port, process.env.HOST || (isProduction ? "0.0.0.0" : "127.0.0.1"), () => {
  console.log(`Campus Find API listening on http://127.0.0.1:${port}`);
});
