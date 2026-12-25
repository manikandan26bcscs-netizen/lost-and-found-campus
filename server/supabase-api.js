import crypto from "node:crypto";
import express from "express";
import multer from "multer";
import { fileTypeFromBuffer } from "file-type";
import { createClient } from "@supabase/supabase-js";

const accessCookie = "campus_find_access";
const refreshCookie = "campus_find_refresh";
const maxPhotoSize = 5 * 1024 * 1024;
const allowedCategories = new Set(["Electronics", "Books", "ID cards", "Bags", "Keys", "Accessories"]);
const allowedPhotoTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: maxPhotoSize, files: 1 } });

function asyncRoute(handler) {
  return (request, response, next) => Promise.resolve(handler(request, response, next)).catch(next);
}

function makeError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function checkResult(result, message = "The database request couldn't be completed.") {
  if (result.error) {
    const error = makeError(message, result.error.code === "23505" ? 409 : result.error.code === "42501" ? 403 : 500);
    error.supabaseCode = result.error.code;
    if (result.error.code === "P0001") {
      error.status = 409;
      error.message = result.error.message;
    }
    throw error;
  }
  return result.data;
}

function createClientFor(url, anonKey, accessToken) {
  return createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
    global: accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined,
  });
}

function readCookie(request, name) {
  const cookie = (request.headers.cookie || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  return cookie ? cookie.slice(name.length + 1) : "";
}

function cookieOptions(isProduction, maxAge) {
  return `Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isProduction ? "; Secure" : ""}`;
}

function setSessionCookies(response, session, isProduction) {
  response.setHeader("Set-Cookie", [
    `${accessCookie}=${session.access_token}; ${cookieOptions(isProduction, session.expires_in || 3600)}`,
    `${refreshCookie}=${session.refresh_token}; ${cookieOptions(isProduction, 60 * 60 * 24 * 30)}`,
  ]);
}

function clearSessionCookies(response, isProduction) {
  response.setHeader("Set-Cookie", [
    `${accessCookie}=; ${cookieOptions(isProduction, 0)}`,
    `${refreshCookie}=; ${cookieOptions(isProduction, 0)}`,
  ]);
}

function validDate(value) {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`))
    && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
}

function validTime(value) {
  if (typeof value !== "string" || !/^\d{2}:\d{2}$/.test(value)) return false;
  const [hours, minutes] = value.split(":").map(Number);
  return hours < 24 && minutes < 60;
}

function publicStudent(student, isAdmin) {
  return {
    id: student.id,
    name: student.full_name,
    email: student.college_email,
    studentId: student.student_id,
    isAdmin,
  };
}

function publicReport(report, studentName) {
  return {
    id: report.id,
    itemName: report.item_name,
    category: report.category,
    type: report.type,
    description: report.description,
    itemDate: report.item_date,
    itemTime: report.item_time,
    location: report.location,
    status: report.status,
    moderationStatus: report.moderation_status,
    photoUrl: report.photo_path ? `/api/reports/${report.id}/photo` : null,
    createdAt: report.created_at,
    ...(studentName ? { studentName } : {}),
  };
}

function publicClaim(claim, item, student) {
  return {
    id: claim.id,
    reportId: claim.item_id,
    itemName: item?.item_name || "Unavailable listing",
    itemType: item?.type || "Found",
    itemStatus: item?.status || "Open",
    requesterName: claim.requester_name,
    reporterName: claim.reporter_name,
    message: claim.message,
    status: claim.status,
    createdAt: claim.created_at,
    decidedAt: claim.decided_at,
    isMyRequest: claim.requester_id === student.id,
    canDecide: student.isAdmin || item?.student_id === student.id,
  };
}

function publicContact(contact, item) {
  return {
    id: contact.id,
    reportId: contact.item_id,
    itemName: item?.item_name || "Unavailable listing",
    itemType: item?.type || "Found",
    itemStatus: item?.status || "Open",
    requesterName: contact.requester_name,
    recipientName: contact.recipient_name,
    message: contact.message,
    status: contact.status,
    createdAt: contact.created_at,
    updatedAt: contact.updated_at,
    isOutgoing: contact.requester_id === contact.currentStudentId,
    canDecide: contact.recipient_id === contact.currentStudentId && contact.status === "Pending",
  };
}

export function createSupabaseRouter({ url, anonKey, bucket = "item-photos", isProduction = false }) {
  const router = express.Router();
  const anonymousClient = createClientFor(url, anonKey);

  async function getStudent(client, authUser) {
    const [studentResult, profileResult, adminResult] = await Promise.all([
      client.from("students").select("id, account_status").eq("id", authUser.id).maybeSingle(),
      client.from("profiles").select("id, full_name, college_email, student_id").eq("id", authUser.id).maybeSingle(),
      client.rpc("is_admin"),
    ]);
    const student = checkResult(studentResult, "Student account couldn't be loaded.");
    const profile = checkResult(profileResult, "Student profile couldn't be loaded.");
    const isAdmin = checkResult(adminResult, "Administrator role couldn't be checked.");
    if (!student || !profile) throw makeError("Student profile is not set up. Run the Supabase schema setup.", 403);
    if (student.account_status !== "Active") throw makeError("Your account is currently disabled. Contact a campus administrator.", 403);
    return { ...publicStudent(profile, isAdmin === true), accountStatus: student.account_status };
  }

  const requireStudent = asyncRoute(async (request, response, next) => {
    let accessToken = readCookie(request, accessCookie);
    const refreshToken = readCookie(request, refreshCookie);
    let authResult = accessToken ? await anonymousClient.auth.getUser(accessToken) : { data: { user: null }, error: true };
    if ((!authResult.data?.user || authResult.error) && refreshToken) {
      const refreshed = await anonymousClient.auth.refreshSession({ refresh_token: refreshToken });
      if (!refreshed.error && refreshed.data.session) {
        accessToken = refreshed.data.session.access_token;
        setSessionCookies(response, refreshed.data.session, isProduction);
        authResult = { data: { user: refreshed.data.user }, error: null };
      }
    }
    if (!authResult.data?.user || authResult.error) {
      return response.status(401).json({ error: "Please sign in to continue." });
    }
    const client = createClientFor(url, anonKey, accessToken);
    request.supabase = client;
    request.student = await getStudent(client, authResult.data.user);
    return next();
  });

  router.get("/session", asyncRoute(async (request, response) => {
    let accessToken = readCookie(request, accessCookie);
    const refreshToken = readCookie(request, refreshCookie);
    let authResult = accessToken ? await anonymousClient.auth.getUser(accessToken) : { data: { user: null }, error: true };
    if ((!authResult.data?.user || authResult.error) && refreshToken) {
      const refreshed = await anonymousClient.auth.refreshSession({ refresh_token: refreshToken });
      if (!refreshed.error && refreshed.data.session) {
        accessToken = refreshed.data.session.access_token;
        setSessionCookies(response, refreshed.data.session, isProduction);
        authResult = { data: { user: refreshed.data.user }, error: null };
      }
    }
    if (!authResult.data?.user || authResult.error) return response.json({ student: null });
    const client = createClientFor(url, anonKey, accessToken);
    return response.json({ student: await getStudent(client, authResult.data.user) });
  }));

  function requireAdmin(request, response, next) {
    if (!request.student?.isAdmin) return response.status(403).json({ error: "Administrator access is required." });
    return next();
  }

  async function selectItems(client, ids) {
    if (!ids.length) return [];
    return checkResult(await client.from("items").select("*").in("id", ids), "Item records couldn't be loaded.");
  }

  async function loadClaims(client, student) {
    const claimRows = checkResult(
      await client.from("claims").select("*").order("created_at", { ascending: false }),
      "Claim requests couldn't be loaded.",
    );
    const items = await selectItems(client, [...new Set(claimRows.map((claim) => claim.item_id))]);
    const itemMap = new Map(items.map((item) => [item.id, item]));
    return claimRows.map((claim) => publicClaim(claim, itemMap.get(claim.item_id), student));
  }

  async function deletePhoto(client, photoPath) {
    if (!photoPath) return;
    const result = await client.storage.from(bucket).remove([photoPath]);
    checkResult(result, "The item was removed, but its stored photo couldn't be deleted.");
  }

  router.get("/config", (_request, response) => response.json({ storageMode: "supabase" }));

  router.post("/auth/register", asyncRoute(async (request, response) => {
    const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
    const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
    const studentId = typeof request.body?.studentId === "string" ? request.body.studentId.trim() : "";
    const password = request.body?.password;
    if (name.length < 2 || name.length > 80) throw makeError("Enter a name between 2 and 80 characters.");
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw makeError("Enter a valid college email address.");
    if (studentId.length < 2 || studentId.length > 40) throw makeError("Enter a student ID between 2 and 40 characters.");
    if (typeof password !== "string" || password.length < 10 || password.length > 128) throw makeError("Your password must be between 10 and 128 characters.");
    if (password !== request.body?.passwordConfirmation) throw makeError("The passwords do not match.");
    const result = await anonymousClient.auth.signUp({
      email,
      password,
      options: { data: { name, student_id: studentId } },
    });
    if (result.error) {
      const error = makeError(result.error.message.includes("already") ? "That college email is already registered." : "Registration couldn't be completed.", result.error.status || 400);
      throw error;
    }
    if (!result.data.session) {
      return response.status(201).json({ verificationRequired: true });
    }
    setSessionCookies(response, result.data.session, isProduction);
    const client = createClientFor(url, anonKey, result.data.session.access_token);
    const student = await getStudent(client, result.data.user);
    return response.status(201).json({ student });
  }));

  router.post("/auth/login", asyncRoute(async (request, response) => {
    const email = typeof request.body?.email === "string" ? request.body.email.trim().toLowerCase() : "";
    const password = typeof request.body?.password === "string" ? request.body.password : "";
    if (!email || password.length > 128) throw makeError("Email or password is incorrect.", 401);
    const result = await anonymousClient.auth.signInWithPassword({ email, password });
    if (result.error || !result.data.session) throw makeError("Email or password is incorrect.", 401);
    const client = createClientFor(url, anonKey, result.data.session.access_token);
    const student = await getStudent(client, result.data.user);
    setSessionCookies(response, result.data.session, isProduction);
    return response.json({ student });
  }));

  router.post("/auth/logout", asyncRoute(async (request, response) => {
    const accessToken = readCookie(request, accessCookie);
    if (accessToken) {
      const client = createClientFor(url, anonKey, accessToken);
      const result = await client.auth.signOut();
      if (result.error && result.error.status !== 401) throw makeError("We couldn't log you out. Please try again.", 500);
    }
    clearSessionCookies(response, isProduction);
    return response.status(204).end();
  }));

  router.get("/dashboard", requireStudent, (request, response) => response.json({ student: request.student }));

  router.patch("/profile", requireStudent, asyncRoute(async (request, response) => {
    const name = typeof request.body?.name === "string" ? request.body.name.trim() : "";
    const studentId = typeof request.body?.studentId === "string" ? request.body.studentId.trim() : "";
    if (name.length < 2 || name.length > 80) throw makeError("Enter a name between 2 and 80 characters.");
    if (studentId.length < 2 || studentId.length > 40) throw makeError("Enter a student ID between 2 and 40 characters.");
    const result = await request.supabase.from("profiles").update({ full_name: name, student_id: studentId })
      .eq("id", request.student.id).select("id, full_name, college_email, student_id").single();
    const profile = checkResult(result, result.error?.code === "23505" ? "That student ID is already in use." : "Profile couldn't be updated.");
    return response.json({ student: publicStudent(profile, request.student.isAdmin) });
  }));

  router.get("/reports", requireStudent, asyncRoute(async (request, response) => {
    const reports = checkResult(
      await request.supabase.from("items").select("*").eq("student_id", request.student.id).order("created_at", { ascending: false }),
      "Your reports couldn't be loaded.",
    );
    return response.json({ reports: reports.map((report) => publicReport(report)) });
  }));

  router.get("/community/reports", requireStudent, asyncRoute(async (request, response) => {
    const reports = checkResult(
      await request.supabase.from("items").select("*").eq("moderation_status", "Approved").order("created_at", { ascending: false }).limit(100),
      "Community reports couldn't be loaded.",
    );
    const ownerIds = [...new Set(reports.map((report) => report.student_id))];
    const names = ownerIds.length
      ? checkResult(await request.supabase.from("student_names").select("id, name").in("id", ownerIds), "Reporter names couldn't be loaded.")
      : [];
    const nameMap = new Map(names.map((student) => [student.id, student.name]));
    return response.json({ reports: reports.map((report) => publicReport(report, nameMap.get(report.student_id) || "Campus student")) });
  }));

  router.post("/reports", requireStudent, upload.single("photo"), asyncRoute(async (request, response) => {
    const { itemName, category, type, description, itemDate, itemTime, location } = request.body || {};
    const name = typeof itemName === "string" ? itemName.trim() : "";
    const cleanDescription = typeof description === "string" ? description.trim() : "";
    const cleanLocation = typeof location === "string" ? location.trim() : "";
    const cleanTime = typeof itemTime === "string" ? itemTime.trim() : "";
    if (name.length < 2 || name.length > 70) throw makeError("Item name must be between 2 and 70 characters.");
    if (!allowedCategories.has(category)) throw makeError("Choose a valid item category.");
    if (type !== "Lost" && type !== "Found") throw makeError("Choose whether the item was lost or found.");
    if (cleanDescription.length < 5 || cleanDescription.length > 1000) throw makeError("Description must be between 5 and 1,000 characters.");
    const invalidTime = type === "Lost" ? !validTime(cleanTime) : cleanTime !== "" && !validTime(cleanTime);
    if (!validDate(itemDate) || invalidTime) throw makeError("Enter a valid date and time.");
    if (cleanLocation.length < 2 || cleanLocation.length > 120) throw makeError("Campus location must be between 2 and 120 characters.");

    let photoPath = null;
    if (request.file) {
      const detectedType = await fileTypeFromBuffer(request.file.buffer);
      if (!detectedType || !allowedPhotoTypes.has(detectedType.mime)) {
        throw makeError("That file isn't a supported image. Upload a JPG, PNG, or WebP photo.");
      }
      photoPath = `${request.student.id}/${crypto.randomUUID()}.${detectedType.ext}`;
      const uploadResult = await request.supabase.storage.from(bucket).upload(photoPath, request.file.buffer, {
        contentType: detectedType.mime,
        upsert: false,
      });
      checkResult(uploadResult, "Photo upload failed. Check the Supabase item-photos bucket and its policies.");
    }

    const result = await request.supabase.from("items").insert({
      student_id: request.student.id,
      item_name: name,
      category,
      type,
      description: cleanDescription,
      item_date: itemDate,
      item_time: cleanTime || null,
      location: cleanLocation,
      photo_path: photoPath,
    }).select("*").single();
    try {
      const report = checkResult(result, "Your report couldn't be saved.");
      return response.status(201).json({ report: publicReport(report) });
    } catch (error) {
      if (photoPath) await deletePhoto(request.supabase, photoPath);
      throw error;
    }
  }));

  router.patch("/reports/:reportId", requireStudent, asyncRoute(async (request, response) => {
    const { itemName, category, type, description, itemDate, itemTime, location } = request.body || {};
    const name = typeof itemName === "string" ? itemName.trim() : "";
    const cleanDescription = typeof description === "string" ? description.trim() : "";
    const cleanLocation = typeof location === "string" ? location.trim() : "";
    const cleanTime = typeof itemTime === "string" ? itemTime.trim() : "";
    if (name.length < 2 || name.length > 70 || !allowedCategories.has(category)
      || (type !== "Lost" && type !== "Found") || cleanDescription.length < 5 || cleanDescription.length > 1000
      || !validDate(itemDate) || (type === "Lost" ? !validTime(cleanTime) : cleanTime !== "" && !validTime(cleanTime))
      || cleanLocation.length < 2 || cleanLocation.length > 120) {
      throw makeError("Check the item details and try again.");
    }
    const result = await request.supabase.from("items").update({
      item_name: name, category, type, description: cleanDescription, item_date: itemDate,
      item_time: cleanTime || null, location: cleanLocation,
    }).eq("id", request.params.reportId).eq("student_id", request.student.id).select("*").maybeSingle();
    const report = checkResult(result, "Report couldn't be updated.");
    if (!report) throw makeError("Report not found.", 404);
    return response.json({ report: publicReport(report) });
  }));

  router.delete("/reports/:reportId", requireStudent, asyncRoute(async (request, response) => {
    const lookup = await request.supabase.from("items").select("id, photo_path")
      .eq("id", request.params.reportId).eq("student_id", request.student.id).maybeSingle();
    const item = checkResult(lookup, "Report couldn't be loaded.");
    if (!item) throw makeError("Report not found.", 404);
    checkResult(await request.supabase.from("items").delete().eq("id", item.id), "Report couldn't be deleted.");
    await deletePhoto(request.supabase, item.photo_path);
    return response.status(204).end();
  }));

  router.get("/reports/:reportId/photo", requireStudent, asyncRoute(async (request, response) => {
    const result = await request.supabase.from("items").select("photo_path")
      .eq("id", request.params.reportId).maybeSingle();
    const item = checkResult(result, "Photo access couldn't be checked.");
    if (!item?.photo_path) throw makeError("Photo not found.", 404);
    const signed = await request.supabase.storage.from(bucket).createSignedUrl(item.photo_path, 3600);
    const signedUrl = checkResult(signed, "Photo couldn't be opened. Check the private Storage bucket policies.");
    return response.redirect(302, signedUrl.signedUrl);
  }));

  router.get("/claims", requireStudent, asyncRoute(async (request, response) => {
    return response.json({ claims: await loadClaims(request.supabase, request.student) });
  }));

  router.post("/reports/:reportId/claims", requireStudent, asyncRoute(async (request, response) => {
    const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
    if (message.length < 10 || message.length > 500) throw makeError("Add a message between 10 and 500 characters to support your claim.");
    const item = checkResult(
      await request.supabase.from("items").select("id, student_id, type, status, moderation_status")
        .eq("id", request.params.reportId).maybeSingle(),
      "Item couldn't be loaded.",
    );
    if (!item) throw makeError("Item not found.", 404);
    if (item.type !== "Found") throw makeError("Claim requests are only available for found items.", 409);
    if (item.student_id === request.student.id) throw makeError("You can't request your own found item.", 403);
    if (item.status !== "Open" || item.moderation_status !== "Approved") throw makeError("This item is no longer available to claim.", 409);
    const claim = checkResult(
      await request.supabase.from("claims").insert({
        item_id: item.id, requester_id: request.student.id, message,
      }).select("*").single(),
      "Your claim request couldn't be sent.",
    );
    const items = await selectItems(request.supabase, [item.id]);
    return response.status(201).json({ claimRequest: publicClaim(claim, items[0], request.student) });
  }));

  router.post("/claims/:claimId/decision", requireStudent, asyncRoute(async (request, response) => {
    const decision = request.body?.decision;
    if (decision !== "Approved" && decision !== "Rejected") throw makeError("Choose approve or reject for this claim.");
    const result = checkResult(
      await request.supabase.rpc("decide_claim", { p_claim_id: request.params.claimId, p_decision: decision }),
      "Claim request couldn't be updated.",
    );
    const claims = await loadClaims(request.supabase, request.student);
    return response.json({ claimRequest: claims.find((claim) => claim.id === result.id) });
  }));

  router.delete("/claims/:claimId", requireStudent, asyncRoute(async (request, response) => {
    const result = await request.supabase.from("claims").delete()
      .eq("id", request.params.claimId).eq("requester_id", request.student.id).eq("status", "Pending").select("id");
    const removed = checkResult(result, "Claim request couldn't be withdrawn.");
    if (!removed.length) throw makeError("Only a pending claim request can be withdrawn.", 409);
    return response.status(204).end();
  }));

  router.get("/notifications", requireStudent, asyncRoute(async (request, response) => {
    const [rows, count] = await Promise.all([
      request.supabase.from("notifications").select("*").order("created_at", { ascending: false }).limit(50),
      request.supabase.from("notifications").select("id", { count: "exact", head: true })
        .eq("recipient_id", request.student.id).is("read_at", null),
    ]);
    const notifications = checkResult(rows, "Notifications couldn't be loaded.");
    checkResult(count, "Unread notification count couldn't be loaded.");
    return response.json({
      unreadCount: count.count || 0,
      notifications: notifications.map((notification) => ({
        id: notification.id,
        type: notification.type,
        title: notification.title,
        message: notification.message,
        reportId: notification.related_item_id,
        createdAt: notification.created_at,
        readAt: notification.read_at,
      })),
    });
  }));

  router.post("/notifications/read-all", requireStudent, asyncRoute(async (request, response) => {
    checkResult(
      await request.supabase.from("notifications").update({ read_at: new Date().toISOString() })
        .eq("recipient_id", request.student.id).is("read_at", null),
      "Notifications couldn't be marked as read.",
    );
    return response.status(204).end();
  }));

  router.patch("/notifications/:notificationId/read", requireStudent, asyncRoute(async (request, response) => {
    const result = await request.supabase.from("notifications").update({ read_at: new Date().toISOString() })
      .eq("id", request.params.notificationId).eq("recipient_id", request.student.id).select("id");
    if (!checkResult(result, "Notification couldn't be marked as read.").length) throw makeError("Notification not found.", 404);
    return response.status(204).end();
  }));

  router.delete("/notifications/:notificationId", requireStudent, asyncRoute(async (request, response) => {
    const result = await request.supabase.from("notifications").delete()
      .eq("id", request.params.notificationId).eq("recipient_id", request.student.id).select("id");
    if (!checkResult(result, "Notification couldn't be deleted.").length) throw makeError("Notification not found.", 404);
    return response.status(204).end();
  }));

  router.get("/contacts", requireStudent, asyncRoute(async (request, response) => {
    const contacts = checkResult(
      await request.supabase.from("contact_requests").select("*").order("updated_at", { ascending: false }),
      "Contact requests couldn't be loaded.",
    );
    const itemRows = await selectItems(request.supabase, [...new Set(contacts.map((contact) => contact.item_id))]);
    const itemMap = new Map(itemRows.map((item) => [item.id, item]));
    return response.json({
      contacts: contacts.map((contact) => publicContact({ ...contact, currentStudentId: request.student.id }, itemMap.get(contact.item_id))),
    });
  }));

  router.post("/reports/:reportId/contact-requests", requireStudent, asyncRoute(async (request, response) => {
    const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
    if (message.length < 10 || message.length > 500) throw makeError("Write a message between 10 and 500 characters.");
    const item = checkResult(
      await request.supabase.from("items").select("id, student_id, item_name, type, status, moderation_status")
        .eq("id", request.params.reportId).maybeSingle(),
      "Item couldn't be loaded.",
    );
    if (!item) throw makeError("Item not found.", 404);
    if (item.student_id === request.student.id) throw makeError("You can't contact yourself about your own item.", 403);
    if (item.status !== "Open" || item.moderation_status !== "Approved") throw makeError("This item is no longer open for contact requests.", 409);
    const contact = checkResult(
      await request.supabase.from("contact_requests").insert({
        item_id: item.id, requester_id: request.student.id, recipient_id: item.student_id, message,
      }).select("*").single(),
      "Your contact request couldn't be sent.",
    );
    return response.status(201).json({ contactRequest: publicContact({ ...contact, currentStudentId: request.student.id }, item) });
  }));

  router.post("/contacts/:contactId/decision", requireStudent, asyncRoute(async (request, response) => {
    const decision = request.body?.decision;
    if (decision !== "Accepted" && decision !== "Declined") throw makeError("Choose accept or decline for this request.");
    const contact = checkResult(
      await request.supabase.rpc("decide_contact", { p_contact_id: request.params.contactId, p_decision: decision }),
      "Contact request couldn't be updated.",
    );
    const items = await selectItems(request.supabase, [contact.item_id]);
    return response.json({ contactRequest: publicContact({ ...contact, currentStudentId: request.student.id }, items[0]) });
  }));

  router.get("/contacts/:contactId/messages", requireStudent, asyncRoute(async (request, response) => {
    const messages = checkResult(
      await request.supabase.from("contact_messages").select("*")
        .eq("contact_request_id", request.params.contactId).order("created_at", { ascending: true }),
      "Conversation couldn't be loaded.",
    );
    return response.json({
      messages: messages.map((message) => ({
        id: message.id,
        senderName: message.sender_name,
        message: message.message,
        createdAt: message.created_at,
        isMine: message.sender_id === request.student.id,
      })),
    });
  }));

  router.post("/contacts/:contactId/messages", requireStudent, asyncRoute(async (request, response) => {
    const message = typeof request.body?.message === "string" ? request.body.message.trim() : "";
    if (message.length < 1 || message.length > 1000) throw makeError("Messages must be between 1 and 1,000 characters.");
    const saved = checkResult(
      await request.supabase.from("contact_messages").insert({
        contact_request_id: request.params.contactId,
        sender_id: request.student.id,
        message,
      }).select("*").single(),
      "Message couldn't be sent. Check that the request has been accepted.",
    );
    return response.status(201).json({
      message: { id: saved.id, senderName: saved.sender_name, message: saved.message, createdAt: saved.created_at, isMine: true },
    });
  }));

  router.get("/admin/overview", requireStudent, requireAdmin, asyncRoute(async (request, response) => {
    const [itemsResult, studentsResult, profilesResult, claimsResult, adminsResult] = await Promise.all([
      request.supabase.from("items").select("*").order("created_at", { ascending: false }),
      request.supabase.from("students").select("id, account_status, created_at").order("created_at", { ascending: false }),
      request.supabase.from("profiles").select("id, full_name, college_email, student_id"),
      request.supabase.from("claims").select("*").order("created_at", { ascending: false }),
      request.supabase.rpc("admin_user_ids"),
    ]);
    const items = checkResult(itemsResult, "Administrator reports couldn't be loaded.");
    const students = checkResult(studentsResult, "Student accounts couldn't be loaded.");
    const profiles = checkResult(profilesResult, "Student profiles couldn't be loaded.");
    const claims = checkResult(claimsResult, "Claim requests couldn't be loaded.");
    const adminIds = new Set(checkResult(adminsResult, "Administrator accounts couldn't be loaded."));
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    const itemMap = new Map(items.map((item) => [item.id, item]));
    const studentRows = students.map((student) => {
      const profile = profileMap.get(student.id);
      return profile ? {
        id: student.id,
        name: profile.full_name,
        email: profile.college_email,
        studentId: profile.student_id,
        accountStatus: student.account_status,
        createdAt: student.created_at,
        isAdmin: adminIds.has(student.id),
      } : null;
    }).filter(Boolean);
    const reportRows = items.map((item) => ({
      ...publicReport(item, profileMap.get(item.student_id)?.full_name || "Campus student"),
      studentName: profileMap.get(item.student_id)?.full_name || "Campus student",
    }));
    const pendingClaims = claims.filter((claim) => claim.status === "Pending").length;
    const approvedClaims = claims.filter((claim) => claim.status === "Approved").length;
    const rejectedClaims = claims.filter((claim) => claim.status === "Rejected").length;
    const activeStudents = students.filter((student) => student.account_status === "Active").length;
    return response.json({
      statistics: {
        reports: items.length,
        lostReports: items.filter((item) => item.type === "Lost").length,
        foundReports: items.filter((item) => item.type === "Found").length,
        claimedReports: items.filter((item) => item.status === "Claimed").length,
        rejectedReports: items.filter((item) => item.moderation_status === "Rejected").length,
        students: students.length,
        activeStudents,
        disabledStudents: students.length - activeStudents,
        claimRequests: claims.length,
        pendingClaims,
        approvedClaims,
        rejectedClaims,
      },
      reports: reportRows,
      students: studentRows,
    });
  }));

  router.patch("/admin/reports/:reportId/moderation", requireStudent, requireAdmin, asyncRoute(async (request, response) => {
    const status = request.body?.status;
    if (status !== "Approved" && status !== "Rejected") throw makeError("Choose approve or reject for this report.");
    checkResult(
      await request.supabase.rpc("admin_moderate_item", { p_item_id: request.params.reportId, p_status: status }),
      "Report moderation couldn't be saved.",
    );
    return response.json({ status });
  }));

  router.delete("/admin/reports/:reportId", requireStudent, requireAdmin, asyncRoute(async (request, response) => {
    const photoPath = checkResult(
      await request.supabase.rpc("admin_delete_item", { p_item_id: request.params.reportId }),
      "Report couldn't be deleted.",
    );
    await deletePhoto(request.supabase, photoPath);
    return response.status(204).end();
  }));

  router.patch("/admin/students/:studentId/status", requireStudent, requireAdmin, asyncRoute(async (request, response) => {
    const status = request.body?.status;
    if (status !== "Active" && status !== "Disabled") throw makeError("Choose activate or disable for this student account.");
    const result = checkResult(
      await request.supabase.rpc("admin_set_student_status", { p_student_id: request.params.studentId, p_status: status }),
      "Student account couldn't be updated.",
    );
    return response.json({ studentId: request.params.studentId, accountStatus: result });
  }));

  router.use((request, response) => response.status(404).json({ error: "API endpoint not found." }));
  router.use((error, _request, response, _next) => {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return response.status(413).json({ error: "Photos must be 5 MB or smaller." });
    }
    if (error.status) return response.status(error.status).json({ error: error.message });
    console.error("Campus Find Supabase request failed:", error);
    return response.status(500).json({ error: "Supabase request failed. Check the server logs and project setup." });
  });

  return router;
}
