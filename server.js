
const express = require("express");
const path = require("path");
const fs = require("fs");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const nodemailer = require("nodemailer");
const multer = require("multer");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 8091;

const DATA_DIR = path.join(__dirname, "data");
const PRODUCTS_FILE = path.join(DATA_DIR, "products.json");
const USERS_FILE = path.join(DATA_DIR, "users.json");
const ORDERS_FILE = path.join(DATA_DIR, "orders.json");
const SESSIONS_FILE = path.join(DATA_DIR, "sessions.json");
const PAYMENT_FILE = path.join(DATA_DIR, "payment.json");
const GIFTCARDS_FILE = path.join(DATA_DIR, "giftcards.json");
const COMPANY_FILE = path.join(DATA_DIR, "company.json");
const ADDRESSES_FILE = path.join(DATA_DIR, "addresses.json");

const UPLOAD_DIR = path.join(__dirname, "public", "uploads", "products");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(session({
  name: "wol_sid",
  secret: process.env.SESSION_SECRET || "world-of-love-v1-secret",
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, sameSite: "lax", maxAge: 1000 * 60 * 60 * 24 * 7 }
}));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const base = path.basename(file.originalname, ext).replace(/[^a-zA-Z0-9-_]/g, "-");
    cb(null, `${Date.now()}-${base}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"];
    if (!allowed.includes(file.mimetype)) return cb(new Error("只支持 jpg、png、webp、gif、svg 图片"));
    cb(null, true);
  }
});

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return fallback;
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
}
function writeJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
}
function readUsers(){ return readJson(USERS_FILE, []); }
function writeUsers(data){ writeJson(USERS_FILE, data); }
function readProducts(){ return readJson(PRODUCTS_FILE, []); }
function writeProducts(data){ writeJson(PRODUCTS_FILE, data); }
function readOrders(){ return readJson(ORDERS_FILE, []); }
function readPayment(){ return readJson(PAYMENT_FILE, {}); }
function readGiftCards(){ return readJson(GIFTCARDS_FILE, []); }
function writeGiftCards(data){ writeJson(GIFTCARDS_FILE, data); }
function makeGiftCode(){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from({length:4}, () => chars[Math.floor(Math.random()*chars.length)]).join("");
  return `WOL-${part()}-${part()}-${part()}`;
}
function writePayment(data){ writeJson(PAYMENT_FILE, data); }
function readCompany(){ return readJson(COMPANY_FILE, {}); }
function readAddresses(){ return readJson(ADDRESSES_FILE, []); }
function writeAddresses(data){ writeJson(ADDRESSES_FILE, data); }
function writeOrders(data){ writeJson(ORDERS_FILE, data); }
function readSessions(){ return readJson(SESSIONS_FILE, {}); }
function writeSessions(data){ writeJson(SESSIONS_FILE, data); }

function includesSearch(value, query){
  if (!query) return true;
  return String(value || "").toLowerCase().includes(String(query || "").toLowerCase());
}

function inDateRange(value, from, to){
  if (!from && !to) return true;
  if (!value) return false;
  const time = new Date(value).getTime();
  if (from && time < new Date(from + "T00:00:00").getTime()) return false;
  if (to && time > new Date(to + "T23:59:59").getTime()) return false;
  return true;
}

function flatText(obj){
  try { return JSON.stringify(obj || {}).toLowerCase(); }
  catch { return ""; }
}


function makeOrderNumber(){
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,"0");
  const day = String(d.getDate()).padStart(2,"0");
  const rand = String(Math.floor(1000 + Math.random()*9000));
  return `WO-${y}${m}${day}-${Date.now().toString().slice(-6)}${rand}`;
}
function money(n){ return Number(Number(n || 0).toFixed(2)); }
function cleanAddress(input = {}){
  return {
    firstName: String(input.firstName || "").trim(),
    lastName: String(input.lastName || "").trim(),
    fullName: String(input.fullName || `${input.firstName || ""} ${input.lastName || ""}`).trim(),
    email: String(input.email || "").trim().toLowerCase(),
    phone: String(input.phone || "").trim(),
    country: String(input.country || "United States").trim(),
    state: String(input.state || "").trim(),
    city: String(input.city || "").trim(),
    address1: String(input.address1 || "").trim(),
    address2: String(input.address2 || "").trim(),
    zip: String(input.zip || "").trim(),
    note: String(input.note || "").trim()
  };
}
function validateShippingAddress(address){
  const required = ["firstName","lastName","email","phone","country","state","city","address1","zip"];
  for (const key of required) if (!address[key]) return `${key} 是必填项`;
  if (!address.email.includes("@")) return "邮箱格式不正确";
  return "";
}
async function sendMailSafe({to, subject, text, html}){
  if(!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD){
    console.log("World of Love 邮件未发送：缺少 Gmail 配置", to, subject);
    return false;
  }
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g,"") }
  });
  await transporter.sendMail({
    from: process.env.MAIL_FROM || `"World of Love" <${process.env.GMAIL_USER}>`,
    to, subject, text, html
  });
  return true;
}
function orderEmailHtml(order){
  const itemsHtml = (order.items || []).map(item => `
    <tr><td style="padding:12px;border-bottom:1px solid #f1d9e3;">${item.cnName || item.name || item.id}</td><td style="padding:12px;border-bottom:1px solid #f1d9e3;text-align:center;">${item.qty || item.quantity || 1}</td><td style="padding:12px;border-bottom:1px solid #f1d9e3;text-align:right;">$${Number(item.price || 0).toFixed(2)}</td></tr>
  `).join("");
  const shipping = order.shippingAddress || {};
  return `<div style="font-family:Arial,sans-serif;background:#fff2f7;padding:28px;"><div style="max-width:680px;margin:auto;background:white;border-radius:24px;padding:30px;border:1px solid #f1d9e3;"><h1>World of Love</h1><p style="color:#8a4b66;">Thank you for your order.</p><div style="background:#fff7fb;border-radius:18px;padding:18px;margin-bottom:22px;"><strong>Order Number</strong><div style="font-size:24px;color:#c85b84;font-weight:900;margin-top:6px;">${order.orderNumber || order.id}</div></div><table style="width:100%;border-collapse:collapse;margin-bottom:22px;"><thead><tr><th style="text-align:left;padding:12px;border-bottom:2px solid #f1d9e3;">Product</th><th style="text-align:center;padding:12px;border-bottom:2px solid #f1d9e3;">Qty</th><th style="text-align:right;padding:12px;border-bottom:2px solid #f1d9e3;">Price</th></tr></thead><tbody>${itemsHtml}</tbody></table><p><strong>Subtotal:</strong> $${Number(order.subtotal || order.total || 0).toFixed(2)}</p><p><strong>Shipping:</strong> $${Number(order.shippingFee || 0).toFixed(2)}</p><p><strong>Tax:</strong> $${Number(order.tax || 0).toFixed(2)}</p><p><strong>Gift Card:</strong> -$${Number(order.giftCardAmount || 0).toFixed(2)}</p><p style="font-size:20px;"><strong>Total:</strong> $${Number(order.grandTotal || order.total || 0).toFixed(2)}</p><p><strong>Payment:</strong> ${order.paymentMethod || "-"} · ${order.paymentStatus || order.status}</p><div style="margin-top:24px;background:#fff7fb;border-radius:18px;padding:18px;"><strong>Shipping Address</strong><p style="margin:8px 0 0;color:#555;line-height:1.7;">${shipping.fullName || ""}<br>${shipping.address1 || ""} ${shipping.address2 || ""}<br>${shipping.city || ""}, ${shipping.state || ""} ${shipping.zip || ""}<br>${shipping.country || ""}</p></div><p style="margin-top:24px;color:#777;font-size:13px;">This email was sent by World of Love LLC.</p></div></div>`;
}
async function sendOrderConfirmation(order){
  const to = order.customerEmail || order.shippingAddress?.email;
  if(!to) return;
  await sendMailSafe({to, subject:`World of Love Order Confirmation ${order.orderNumber || order.id}`, text:`Thank you for your order. Order Number: ${order.orderNumber || order.id}.`, html:orderEmailHtml(order)});
}
async function sendShippingEmail(order){
  const to = order.customerEmail || order.shippingAddress?.email;
  if(!to) return;
  await sendMailSafe({to, subject:`Your World of Love order has shipped`, text:`Your order ${order.orderNumber || order.id} has shipped. Carrier: ${order.carrier || "-"}, Tracking Number: ${order.trackingNumber || "-"}.`, html:`<div style="font-family:Arial,sans-serif;background:#fff2f7;padding:28px;"><div style="max-width:640px;margin:auto;background:white;border-radius:24px;padding:30px;border:1px solid #f1d9e3;"><h1>World of Love</h1><h2>Your order has shipped</h2><p><strong>Order:</strong> ${order.orderNumber || order.id}</p><p><strong>Carrier:</strong> ${order.carrier || "-"}</p><p><strong>Tracking Number:</strong> ${order.trackingNumber || "-"}</p></div></div>`});
}


function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt,
    lastLoginAt: user.lastLoginAt,
    lastVisitAt: user.lastVisitAt,
    visitCount: user.visitCount || 0
  };
}
function getCustomer(req){ return req.session.customer || null; }
function getAdmin(req){ return req.session.admin || null; }
function requireCustomer(req,res,next){ if(!getCustomer(req)) return res.redirect("/"); next(); }
function requireAdmin(req,res,next){ if(!getAdmin(req)) return res.redirect("/admin"); next(); }

function makeCode(){ return String(Math.floor(100000 + Math.random() * 900000)); }
function makeCaptchaText(){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({length:5}, () => chars[Math.floor(Math.random()*chars.length)]).join("");
}
function captchaSvg(text){
  return `<svg xmlns="http://www.w3.org/2000/svg" width="170" height="54">
  <rect width="170" height="54" rx="14" fill="#fff8f2"/>
  <line x1="10" y1="18" x2="160" y2="35" stroke="#c9b3a5"/>
  <line x1="15" y1="40" x2="145" y2="12" stroke="#c9b3a5"/>
  <text x="85" y="36" text-anchor="middle" font-family="Arial" font-size="26" font-weight="800" letter-spacing="5" fill="#7f2f50">${text}</text>
  </svg>`;
}
async function sendEmailCode(email, code, purpose="register"){
  const purposeText = purpose === "reset" ? "重置密码" : "注册账号";
  if(!process.env.GMAIL_USER || !process.env.GMAIL_APP_PASSWORD){
    console.log("");
    console.log("========================================");
    console.log(" World of Love 邮箱验证码");
    console.log("----------------------------------------");
    console.log(` 用途: ${purposeText}`);
    console.log(` 邮箱: ${email}`);
    console.log(` 验证码: ${code}`);
    console.log(" 有效期: 10分钟");
    console.log("========================================");
    console.log("");
    return;
  }
  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: { user: process.env.GMAIL_USER, pass: String(process.env.GMAIL_APP_PASSWORD || "").replace(/\s/g,"") }
  });
  await transporter.sendMail({
    from: process.env.MAIL_FROM || `"World of Love" <${process.env.GMAIL_USER}>`,
    to: email,
    subject: `World of Love ${purposeText}验证码`,
    text: `Your World of Love verification code is: ${code}. It expires in 10 minutes.`
  });
}
function markOnline(user, req) {
  if(!user) return;
  const sessions = readSessions();
  sessions[user.id] = {
    userId: user.id,
    role: user.role,
    lastSeenAt: new Date().toISOString(),
    ip: req.ip || req.socket.remoteAddress || "",
    userAgent: req.headers["user-agent"] || ""
  };
  writeSessions(sessions);
}
function isOnline(userId){
  const s = readSessions()[userId];
  if(!s) return false;
  return Date.now() - new Date(s.lastSeenAt).getTime() < 5 * 60 * 1000;
}
function touchCustomer(req){
  const c = getCustomer(req);
  if(!c) return;
  const users = readUsers();
  const u = users.find(x => x.id === c.id && x.role === "customer");
  if(!u) return;
  u.lastVisitAt = new Date().toISOString();
  u.visitCount = Number(u.visitCount || 0) + 1;
  u.lastIp = req.ip || req.socket.remoteAddress || "";
  u.lastUserAgent = req.headers["user-agent"] || "";
  writeUsers(users);
  req.session.customer = publicUser(u);
  markOnline(u, req);
}

app.get("/", (req,res)=>{
  if(getCustomer(req)){ touchCustomer(req); return res.sendFile(path.join(__dirname,"views","shop.html")); }
  res.sendFile(path.join(__dirname,"views","front-gate.html"));
});
app.get("/account", requireCustomer, (req,res)=>{ touchCustomer(req); res.sendFile(path.join(__dirname,"views","account.html")); });
app.get("/checkout", requireCustomer, (req,res)=>{ touchCustomer(req); res.sendFile(path.join(__dirname,"views","checkout.html")); });
app.get("/privacy", (req,res)=>res.sendFile(path.join(__dirname,"views","privacy.html")));
app.get("/terms", (req,res)=>res.sendFile(path.join(__dirname,"views","terms.html")));
app.get("/shipping", (req,res)=>res.sendFile(path.join(__dirname,"views","shipping.html")));
app.get("/refund", (req,res)=>res.sendFile(path.join(__dirname,"views","refund.html")));
app.get("/cookies", (req,res)=>res.sendFile(path.join(__dirname,"views","cookies.html")));
app.get("/admin", (req,res)=>{
  if(getAdmin(req)) return res.redirect("/admin.html");
  res.sendFile(path.join(__dirname,"views","admin-gate.html"));
});
app.get("/admin.html", requireAdmin, (req,res)=>res.sendFile(path.join(__dirname,"views","admin.html")));

app.get("/api/captcha", (req,res)=>{
  const text = makeCaptchaText();
  req.session.captcha = text.toLowerCase();
  res.setHeader("Content-Type","image/svg+xml");
  res.send(captchaSvg(text));
});
app.post("/api/send-email-code", async (req,res)=>{
  try{
    const email = String(req.body.email || "").trim().toLowerCase();
    if(!email.endsWith("@gmail.com")) return res.status(400).json({error:"请使用 Gmail 邮箱注册"});
    const purpose = req.body.purpose === "reset" ? "reset" : "register";
    const code = makeCode();
    req.session.emailCode = { email, code, purpose, expiresAt: Date.now() + 10*60*1000 };
    await sendEmailCode(email, code, purpose);
    res.json({success:true, message: process.env.GMAIL_USER ? "验证码已发送到邮箱，请查收。" : "验证码已生成。开发模式下请查看 PowerShell 终端里的验证码。"});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.post("/api/register", async (req,res)=>{
  try{
    const {email, username, password, emailCode, captcha, role} = req.body;
    const finalRole = role === "admin" ? "admin" : "customer";
    const normalizedEmail = String(email || "").trim().toLowerCase();
    if(!normalizedEmail || !username || !password || !emailCode) return res.status(400).json({error:"邮箱、账号、密码、邮箱验证码都是必填项"});
    if(!normalizedEmail.endsWith("@gmail.com")) return res.status(400).json({error:"请使用 Gmail 邮箱注册"});
    if(finalRole === "admin" && (!captcha || String(captcha).toLowerCase() !== req.session.captcha)) return res.status(400).json({error:"图形验证码错误"});
    const st = req.session.emailCode;
    if(!st || st.email !== normalizedEmail || st.purpose !== "register") return res.status(400).json({error:"请先发送注册邮箱验证码"});
    if(Date.now() > st.expiresAt) return res.status(400).json({error:"邮箱验证码已过期"});
    if(String(emailCode) !== String(st.code)) return res.status(400).json({error:"邮箱验证码错误"});
    const users = readUsers();
    if(users.some(u => u.email === normalizedEmail && u.role === finalRole)) return res.status(400).json({error: finalRole === "admin" ? "该邮箱已注册管理员账号" : "该邮箱已注册客户账号"});
    if(users.some(u => u.username.toLowerCase() === String(username).toLowerCase() && u.role === finalRole)) return res.status(400).json({error: finalRole === "admin" ? "该管理员账号名已存在" : "该客户账号名已存在"});
    const now = new Date().toISOString();
    const user = {
      id: (finalRole === "admin" ? "ADM-" : "CUS-") + Date.now(),
      email: normalizedEmail,
      username,
      passwordHash: await bcrypt.hash(password,10),
      role: finalRole,
      createdAt: now,
      lastLoginAt: now,
      lastVisitAt: finalRole === "customer" ? now : null,
      visitCount: finalRole === "customer" ? 1 : 0,
      lastIp: req.ip || req.socket.remoteAddress || "",
      lastUserAgent: req.headers["user-agent"] || ""
    };
    users.push(user);
    writeUsers(users);
    if(finalRole === "admin") req.session.admin = publicUser(user);
    else req.session.customer = publicUser(user);
    markOnline(user, req);
    delete req.session.emailCode;
    res.json({success:true, user:publicUser(user), redirect: finalRole === "admin" ? "/admin.html" : "/"});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.post("/api/login", async (req,res)=>{
  try{
    const targetRole = req.body.role === "admin" ? "admin" : "customer";
    const account = String(req.body.account || "").trim().toLowerCase();
    const users = readUsers();
    const user = users.find(u => (u.email === account || u.username.toLowerCase() === account) && u.role === targetRole);
    if(!user) return res.status(400).json({error: targetRole === "admin" ? "管理员账号不存在" : "客户账号不存在"});
    const ok = await bcrypt.compare(req.body.password || "", user.passwordHash);
    if(!ok) return res.status(400).json({error:"密码错误"});
    const now = new Date().toISOString();
    user.lastLoginAt = now;
    user.lastIp = req.ip || req.socket.remoteAddress || "";
    user.lastUserAgent = req.headers["user-agent"] || "";
    if(targetRole === "customer"){ user.lastVisitAt = now; user.visitCount = Number(user.visitCount || 0) + 1; }
    writeUsers(users);
    if(targetRole === "admin") req.session.admin = publicUser(user);
    else req.session.customer = publicUser(user);
    markOnline(user, req);
    res.json({success:true, user:publicUser(user), redirect: targetRole === "admin" ? "/admin.html" : "/"});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.post("/api/logout", (req,res)=>{
  const type = req.query.type || req.body.type;
  const sessions = readSessions();
  if(type === "admin" && req.session.admin){ delete sessions[req.session.admin.id]; delete req.session.admin; }
  else if(type === "customer" && req.session.customer){ delete sessions[req.session.customer.id]; delete req.session.customer; }
  else{
    if(req.session.admin) delete sessions[req.session.admin.id];
    if(req.session.customer) delete sessions[req.session.customer.id];
    delete req.session.admin; delete req.session.customer;
  }
  writeSessions(sessions);
  res.json({success:true});
});

app.get("/api/addresses", requireCustomer, (req,res)=>{
  const c = getCustomer(req);
  res.json(readAddresses().filter(a => a.customerId === c.id));
});
app.post("/api/addresses", requireCustomer, (req,res)=>{
  const c = getCustomer(req);
  const address = cleanAddress(req.body);
  const err = validateShippingAddress(address);
  if(err) return res.status(400).json({error: err});
  const addresses = readAddresses();
  const record = { id: "ADDR-" + Date.now(), customerId: c.id, ...address, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  addresses.unshift(record);
  writeAddresses(addresses);
  res.json({success:true, address: record});
});
app.get("/api/company", (req,res)=>res.json(readCompany()));

app.get("/api/me", (req,res)=>{
  if(getCustomer(req)) touchCustomer(req);
  res.json({customer:getCustomer(req), admin:getAdmin(req), user:getCustomer(req)||getAdmin(req)||null});
});
app.post("/api/change-password", async (req,res)=>{
  try{
    const current = getCustomer(req) || getAdmin(req);
    if(!current) return res.status(401).json({error:"请先登录"});
    const users = readUsers();
    const user = users.find(u => u.id === current.id && u.role === current.role);
    if(!user) return res.status(404).json({error:"账号不存在"});
    const ok = await bcrypt.compare(req.body.oldPassword || "", user.passwordHash);
    if(!ok) return res.status(400).json({error:"旧密码错误"});
    user.passwordHash = await bcrypt.hash(req.body.newPassword || "", 10);
    writeUsers(users);
    res.json({success:true, message:"密码已修改"});
  }catch(e){ res.status(500).json({error:e.message}); }
});


app.get("/api/payment-config", (req, res) => {
  const p = readPayment();
  res.json({
    currency: p.currency || "USD",
    mode: p.mode || "sandbox",
    paypalEnabled: !!p.paypal?.enabled,
    paypalClientId: p.paypal?.clientId || "sb",
    stripeEnabled: !!p.stripe?.enabled,
    stripePublishableKey: p.stripe?.publishableKey || "",
    cardsEnabled: !!p.cards?.enabled,
    applePayEnabled: !!p.applePay?.enabled,
    googlePayEnabled: !!p.googlePay?.enabled,
    cashAppPayEnabled: !!p.cashAppPay?.enabled,
    klarnaEnabled: !!p.klarna?.enabled,
    affirmEnabled: !!p.affirm?.enabled,
    giftCardEnabled: !!p.giftCard?.enabled,
    shopPayEnabled: !!p.shopPay?.enabled
  });
});



app.get("/api/admin/payment-settings", requireAdmin, (req, res) => {
  res.json(readPayment());
});

app.post("/api/admin/payment-settings", requireAdmin, (req, res) => {
  const b = req.body || {};
  const cur = readPayment();
  const next = {
    currency: String(b.currency || "USD").trim().toUpperCase(),
    mode: b.mode === "live" ? "live" : "sandbox",
    paypal: {
      enabled: !!b.paypalEnabled,
      mode: b.paypalMode === "live" ? "live" : "sandbox",
      clientId: String(b.paypalClientId || "").trim() || "sb",
      clientSecret: String(b.paypalClientSecret || cur.paypal?.clientSecret || "").trim(),
      webhookId: String(b.paypalWebhookId || "").trim(),
      merchantEmail: String(b.paypalMerchantEmail || "").trim()
    },
    stripe: {
      enabled: !!b.stripeEnabled,
      publishableKey: String(b.stripePublishableKey || "").trim(),
      secretKey: String(b.stripeSecretKey || cur.stripe?.secretKey || "").trim(),
      webhookSecret: String(b.stripeWebhookSecret || cur.stripe?.webhookSecret || "").trim(),
      accountId: String(b.stripeAccountId || "").trim(),
      statementDescriptor: String(b.stripeStatementDescriptor || "WORLD OF LOVE").trim()
    },
    cards: {
      enabled: !!b.cardsEnabled,
      provider: String(b.cardsProvider || "Stripe").trim(),
      captureMethod: b.captureMethod === "manual" ? "manual" : "automatic"
    },
    applePay: {
      enabled: !!b.applePayEnabled,
      provider: String(b.applePayProvider || "Stripe").trim(),
      merchantId: String(b.applePayMerchantId || "").trim(),
      domainName: String(b.applePayDomainName || "").trim(),
      merchantDisplayName: String(b.applePayDisplayName || "World of Love").trim()
    },
    googlePay: {
      enabled: !!b.googlePayEnabled,
      provider: String(b.googlePayProvider || "Stripe").trim(),
      merchantId: String(b.googlePayMerchantId || "").trim(),
      merchantName: String(b.googlePayMerchantName || "World of Love").trim(),
      environment: b.googlePayEnvironment === "PRODUCTION" ? "PRODUCTION" : "TEST"
    },
    cashAppPay: {
      enabled: !!b.cashAppPayEnabled,
      provider: String(b.cashAppPayProvider || "Stripe").trim(),
      accountId: String(b.cashAppPayAccountId || "").trim(),
      webhookSecret: String(b.cashAppPayWebhookSecret || cur.cashAppPay?.webhookSecret || "").trim()
    },
    klarna: {
      enabled: !!b.klarnaEnabled,
      provider: String(b.klarnaProvider || "Stripe").trim(),
      merchantId: String(b.klarnaMerchantId || "").trim(),
      region: String(b.klarnaRegion || "US").trim().toUpperCase(),
      minimumAmount: Number(b.klarnaMinimumAmount || 35),
      maximumAmount: Number(b.klarnaMaximumAmount || 10000)
    },
    affirm: {
      enabled: !!b.affirmEnabled,
      provider: String(b.affirmProvider || "Affirm").trim(),
      publicApiKey: String(b.affirmPublicApiKey || "").trim(),
      privateApiKey: String(b.affirmPrivateApiKey || cur.affirm?.privateApiKey || "").trim(),
      merchantId: String(b.affirmMerchantId || "").trim(),
      mode: b.affirmMode === "live" ? "live" : "sandbox"
    },
    giftCard: {
      enabled: !!b.giftCardEnabled,
      internalBalanceSystem: !!b.giftCardInternalBalanceSystem,
      allowPartialRedemption: !!b.giftCardAllowPartialRedemption,
      defaultCurrency: String(b.giftCardDefaultCurrency || "USD").trim().toUpperCase(),
      codePrefix: String(b.giftCardCodePrefix || "WOL").trim().toUpperCase()
    },
    shopPay: {
      enabled: !!b.shopPayEnabled,
      provider: "Shopify",
      shopifyStoreUrl: String(b.shopifyStoreUrl || "").trim(),
      storefrontAccessToken: String(b.shopifyStorefrontAccessToken || cur.shopPay?.storefrontAccessToken || "").trim(),
      adminApiToken: String(b.shopifyAdminApiToken || cur.shopPay?.adminApiToken || "").trim(),
      note: "Shop Pay usually requires Shopify ecosystem support."
    }
  };
  writePayment(next);
  res.json({ success: true, payment: next });
});




app.get("/api/admin/giftcards", requireAdmin, (req, res) => {
  res.json(readGiftCards());
});

app.post("/api/admin/giftcards", requireAdmin, (req, res) => {
  const amount = Number(req.body.amount || 0);

  if (amount <= 0) {
    return res.status(400).json({ error: "礼品卡金额必须大于 0" });
  }

  const cards = readGiftCards();
  const now = new Date().toISOString();
  const code = String(req.body.code || "").trim().toUpperCase() || makeGiftCode();

  if (cards.some(card => card.code === code)) {
    return res.status(400).json({ error: "礼品卡代码已存在" });
  }

  const card = {
    id: "GC-" + Date.now(),
    code,
    initialBalance: amount,
    balance: amount,
    currency: req.body.currency || "USD",
    status: "active",
    note: req.body.note || "",
    expiresAt: req.body.expiresAt || "",
    createdAt: now,
    history: []
  };

  cards.unshift(card);
  writeGiftCards(cards);

  res.json({ success: true, card });
});

app.post("/api/admin/giftcards/:id/toggle", requireAdmin, (req, res) => {
  const cards = readGiftCards();
  const card = cards.find(c => c.id === req.params.id);

  if (!card) return res.status(404).json({ error: "礼品卡不存在" });

  card.status = card.status === "active" ? "disabled" : "active";
  writeGiftCards(cards);

  res.json({ success: true, card });
});

app.post("/api/giftcard/check", requireCustomer, (req, res) => {
  const code = String(req.body.code || "").trim().toUpperCase();
  const total = Number(req.body.total || 0);
  const card = readGiftCards().find(c => c.code === code);

  if (!card) return res.status(404).json({ error: "礼品卡不存在" });
  if (card.status !== "active") return res.status(400).json({ error: "礼品卡已停用" });

  if (card.expiresAt && new Date(card.expiresAt).getTime() < Date.now()) {
    return res.status(400).json({ error: "礼品卡已过期" });
  }

  if (Number(card.balance || 0) <= 0) {
    return res.status(400).json({ error: "礼品卡余额不足" });
  }

  const appliedAmount = Math.min(Number(card.balance), total);

  res.json({
    success: true,
    code: card.code,
    balance: Number(card.balance),
    appliedAmount,
    remainingToPay: Math.max(0, total - appliedAmount),
    currency: card.currency || "USD"
  });
});

app.get("/api/products", (req,res)=>{
  if(getCustomer(req) || getAdmin(req)) return res.json(readProducts());
  res.status(401).json({error:"请先登录"});
});
app.post("/api/upload-product-image", requireAdmin, upload.single("image"), (req,res)=>{
  if(!req.file) return res.status(400).json({error:"请选择图片文件"});
  res.json({success:true, imagePath:`/uploads/products/${req.file.filename}`});
});
app.post("/api/products", requireAdmin, (req,res)=>{
  const item = req.body;
  const products = readProducts();
  if(!item.id || !item.cnName || !item.price) return res.status(400).json({error:"商品 ID、中文名、价格是必填项"});
  if(products.some(p => p.id === item.id)) return res.status(400).json({error:"商品 ID 已存在"});
  products.push({
    id:item.id, name:item.name || item.cnName, cnName:item.cnName, category:item.category || "Care",
    price:Number(item.price), oldPrice:Number(item.oldPrice || item.price),
    image:item.image || "images/products/couples-kit.svg", badge:item.badge || "New",
    rating:Number(item.rating || 4.8), reviews:Number(item.reviews || 0), description:item.description || ""
  });
  writeProducts(products);
  res.json({success:true});
});
app.delete("/api/products/:id", requireAdmin, (req,res)=>{
  writeProducts(readProducts().filter(p => p.id !== req.params.id));
  res.json({success:true});
});
app.post("/api/orders", requireCustomer, async (req,res)=>{
  try{
    const c = getCustomer(req);
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    const subtotal = money(req.body.subtotal || req.body.total || 0);
    const shippingFee = money(req.body.shippingFee || 0);
    const tax = money(req.body.tax || 0);
    const discount = money(req.body.discount || 0);
    const totalBeforeGift = money(subtotal + shippingFee + tax - discount);
    if(!items.length || subtotal <= 0) return res.status(400).json({error:"购物车为空，无法创建订单"});

    const shippingAddress = cleanAddress(req.body.shippingAddress || {});
    const billingAddress = req.body.sameAsShipping ? shippingAddress : cleanAddress(req.body.billingAddress || {});
    const addressError = validateShippingAddress(shippingAddress);
    if(addressError) return res.status(400).json({error:"收货地址错误：" + addressError});

    let giftCardApplied = null;
    let giftCardAmount = 0;
    let finalPaymentStatus = req.body.paymentStatus === "Paid" ? "Paid" : "Pending Payment";

    if (req.body.giftCardCode) {
      const cards = readGiftCards();
      const code = String(req.body.giftCardCode || "").trim().toUpperCase();
      const card = cards.find(ca => ca.code === code);
      if (!card) return res.status(404).json({ error: "礼品卡不存在" });
      if (card.status !== "active") return res.status(400).json({ error: "礼品卡已停用" });
      if (card.expiresAt && new Date(card.expiresAt).getTime() < Date.now()) return res.status(400).json({ error: "礼品卡已过期" });
      giftCardAmount = Math.min(Number(card.balance || 0), totalBeforeGift);
      if (giftCardAmount <= 0) return res.status(400).json({ error: "礼品卡余额不足" });
      card.balance = money(Number(card.balance) - giftCardAmount);
      card.history = card.history || [];
      card.history.unshift({ orderId: "pending", customerId: c.id, customerEmail: c.email, amount: giftCardAmount, usedAt: new Date().toISOString() });
      giftCardApplied = { id: card.id, code: card.code, amount: giftCardAmount, remainingBalance: card.balance };
      if (giftCardAmount >= totalBeforeGift) finalPaymentStatus = "Paid";
      writeGiftCards(cards);
    }

    const grandTotal = money(totalBeforeGift);
    const amountDue = money(grandTotal - giftCardAmount);
    const orders = readOrders();
    const now = new Date().toISOString();
    const order = {
      id:"ORD-" + Date.now(), orderNumber: makeOrderNumber(),
      customerId:c.id, customerEmail:c.email, customerUsername:c.username,
      customerName: shippingAddress.fullName, customerPhone: shippingAddress.phone,
      items, subtotal, shippingFee, tax, discount, total: grandTotal, grandTotal,
      shippingAddress, billingAddress, sameAsShipping: !!req.body.sameAsShipping, deliveryNote: shippingAddress.note || req.body.deliveryNote || "",
      status: finalPaymentStatus === "Paid" ? "Paid" : "Pending Payment",
      orderStatus: finalPaymentStatus === "Paid" ? "Processing" : "Pending Payment",
      fulfillmentStatus: "Unfulfilled",
      paymentMethod: req.body.paymentMethod || (giftCardApplied && giftCardApplied.amount >= grandTotal ? "Gift Card" : (finalPaymentStatus === "Paid" ? "PayPal" : "Manual Test")),
      paymentStatus: finalPaymentStatus, giftCardCode: giftCardApplied ? giftCardApplied.code : "", giftCardAmount, amountDue,
      paypalOrderId: req.body.paypalOrderId || "", transactionId: req.body.transactionId || req.body.paypalOrderId || "",
      paidAt: finalPaymentStatus === "Paid" ? now : null, carrier: "", trackingNumber: "", shippedAt: null, deliveredAt: null, adminNote: "", createdAt: now, updatedAt: now
    };
    orders.unshift(order);
    writeOrders(orders);

    const addresses = readAddresses();
    const exists = addresses.some(a => a.customerId === c.id && a.address1 === shippingAddress.address1 && a.zip === shippingAddress.zip);
    if(!exists){ addresses.unshift({ id:"ADDR-" + Date.now(), customerId:c.id, ...shippingAddress, createdAt: now, updatedAt: now }); writeAddresses(addresses); }

    if (giftCardApplied) {
      const cards = readGiftCards();
      const card = cards.find(ca => ca.id === giftCardApplied.id);
      if (card && card.history && card.history.length) { card.history[0].orderId = order.id; writeGiftCards(cards); }
    }
    if(order.paymentStatus === "Paid") sendOrderConfirmation(order).catch(err => console.error("Order email failed:", err.message));
    res.json({success:true, order});
  }catch(e){ res.status(500).json({error:e.message}); }
});
app.get("/api/my-orders", requireCustomer, (req,res)=>{
  const c = getCustomer(req);
  res.json(readOrders().filter(o => o.customerId === c.id));
});
app.get("/api/admin/users", requireAdmin, (req,res)=>{
  const orders = readOrders();
  const q = String(req.query.q || "").trim().toLowerCase();
  const role = String(req.query.role || "").trim();
  const online = String(req.query.online || "").trim();
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();

  let users = readUsers().map(u => {
    const os = orders.filter(o => o.customerId === u.id);
    return {
      id:u.id, email:u.email, username:u.username, role:u.role, createdAt:u.createdAt,
      lastLoginAt:u.lastLoginAt, lastVisitAt:u.lastVisitAt, visitCount:u.visitCount||0,
      lastIp:u.lastIp||"", isOnline:isOnline(u.id), onlineText:isOnline(u.id)?"在线":"离线",
      orderCount:os.length, totalSpent:os.reduce((s,o)=>s+Number(o.grandTotal || o.total||0),0),
      phone: os[0]?.customerPhone || os[0]?.shippingAddress?.phone || ""
    };
  });

  if (q) {
    users = users.filter(u =>
      includesSearch(u.id, q) ||
      includesSearch(u.email, q) ||
      includesSearch(u.username, q) ||
      includesSearch(u.phone, q) ||
      includesSearch(u.lastIp, q)
    );
  }

  if (role) users = users.filter(u => u.role === role);
  if (online === "online") users = users.filter(u => u.isOnline);
  if (online === "offline") users = users.filter(u => !u.isOnline);
  users = users.filter(u => inDateRange(u.createdAt, from, to));

  res.json({ total: users.length, users });
});
app.get("/api/admin/customers/:id", requireAdmin, (req,res)=>{
  const user = readUsers().find(u => u.id === req.params.id && u.role === "customer");
  if(!user) return res.status(404).json({error:"客户不存在"});
  const orders = readOrders().filter(o => o.customerId === user.id);
  res.json({
    customer:{
      id:user.id, email:user.email, username:user.username, role:user.role, createdAt:user.createdAt,
      lastLoginAt:user.lastLoginAt, lastVisitAt:user.lastVisitAt, visitCount:user.visitCount||0,
      lastIp:user.lastIp||"", lastUserAgent:user.lastUserAgent||"", isOnline:isOnline(user.id), onlineText:isOnline(user.id)?"在线":"离线"
    },
    orders
  });
});

app.get("/api/admin/dashboard-stats", requireAdmin, (req,res)=>{
  const orders = readOrders();
  const users = readUsers();
  const today = new Date().toISOString().slice(0,10);
  const todayOrders = orders.filter(o => String(o.createdAt || "").slice(0,10) === today);
  const paidOrders = orders.filter(o => o.paymentStatus === "Paid");
  res.json({
    totalOrders: orders.length,
    todayOrders: todayOrders.length,
    totalSales: money(paidOrders.reduce((s,o)=>s+Number(o.grandTotal || o.total || 0),0)),
    todaySales: money(todayOrders.filter(o=>o.paymentStatus==="Paid").reduce((s,o)=>s+Number(o.grandTotal || o.total || 0),0)),
    pendingShipment: orders.filter(o => o.paymentStatus === "Paid" && o.fulfillmentStatus !== "Shipped" && o.fulfillmentStatus !== "Delivered").length,
    newCustomers: users.filter(u => u.role === "customer" && String(u.createdAt || "").slice(0,10) === today).length
  });
});
app.get("/api/admin/orders/:id", requireAdmin, (req,res)=>{
  const order = readOrders().find(o => o.id === req.params.id || o.orderNumber === req.params.id);
  if(!order) return res.status(404).json({error:"订单不存在"});
  res.json(order);
});
app.post("/api/admin/orders/:id", requireAdmin, async (req,res)=>{
  const orders = readOrders();
  const order = orders.find(o => o.id === req.params.id || o.orderNumber === req.params.id);
  if(!order) return res.status(404).json({error:"订单不存在"});
  const beforeFulfillment = order.fulfillmentStatus;
  const fields = ["orderStatus","fulfillmentStatus","paymentStatus","carrier","trackingNumber","adminNote"];
  for(const key of fields) if(req.body[key] !== undefined) order[key] = String(req.body[key] || "").trim();
  if(order.fulfillmentStatus === "Shipped" && !order.shippedAt) order.shippedAt = new Date().toISOString();
  if(order.fulfillmentStatus === "Delivered" && !order.deliveredAt) order.deliveredAt = new Date().toISOString();
  order.status = order.paymentStatus || order.status;
  order.updatedAt = new Date().toISOString();
  writeOrders(orders);
  if(beforeFulfillment !== "Shipped" && order.fulfillmentStatus === "Shipped") sendShippingEmail(order).catch(err => console.error("Shipping email failed:", err.message));
  res.json({success:true, order});
});
app.get("/api/admin/orders", requireAdmin, (req,res)=>res.json(readOrders()));


app.get("/api/admin/search/orders", requireAdmin, (req,res)=>{
  const q = String(req.query.q || "").trim().toLowerCase();
  const paymentStatus = String(req.query.paymentStatus || "").trim();
  const orderStatus = String(req.query.orderStatus || "").trim();
  const fulfillmentStatus = String(req.query.fulfillmentStatus || "").trim();
  const from = String(req.query.from || "").trim();
  const to = String(req.query.to || "").trim();

  let orders = readOrders();

  if (q) {
    orders = orders.filter(o =>
      includesSearch(o.id, q) ||
      includesSearch(o.orderNumber, q) ||
      includesSearch(o.customerId, q) ||
      includesSearch(o.customerEmail, q) ||
      includesSearch(o.customerUsername, q) ||
      includesSearch(o.customerName, q) ||
      includesSearch(o.customerPhone, q) ||
      includesSearch(o.paymentMethod, q) ||
      includesSearch(o.paypalOrderId, q) ||
      includesSearch(o.transactionId, q) ||
      includesSearch(o.giftCardCode, q) ||
      includesSearch(o.carrier, q) ||
      includesSearch(o.trackingNumber, q) ||
      includesSearch(o.shippingAddress?.fullName, q) ||
      includesSearch(o.shippingAddress?.phone, q) ||
      includesSearch(o.shippingAddress?.email, q) ||
      includesSearch(o.shippingAddress?.city, q) ||
      includesSearch(o.shippingAddress?.state, q) ||
      includesSearch(o.shippingAddress?.zip, q) ||
      flatText(o.items).includes(q)
    );
  }

  if (paymentStatus) orders = orders.filter(o => o.paymentStatus === paymentStatus);
  if (orderStatus) orders = orders.filter(o => o.orderStatus === orderStatus);
  if (fulfillmentStatus) orders = orders.filter(o => o.fulfillmentStatus === fulfillmentStatus);
  orders = orders.filter(o => inDateRange(o.createdAt, from, to));

  res.json({ total: orders.length, orders });
});

app.get("/api/admin/search/products", requireAdmin, (req,res)=>{
  const q = String(req.query.q || "").trim().toLowerCase();
  const category = String(req.query.category || "").trim();

  let products = readProducts();

  if (q) {
    products = products.filter(p =>
      includesSearch(p.id, q) ||
      includesSearch(p.name, q) ||
      includesSearch(p.cnName, q) ||
      includesSearch(p.category, q) ||
      includesSearch(p.description, q) ||
      includesSearch(p.badge, q)
    );
  }

  if (category) products = products.filter(p => p.category === category);

  res.json({ total: products.length, products });
});

app.get("/api/admin/search/giftcards", requireAdmin, (req,res)=>{
  const q = String(req.query.q || "").trim().toLowerCase();
  const status = String(req.query.status || "").trim();

  let cards = readGiftCards();

  if (q) {
    cards = cards.filter(card =>
      includesSearch(card.id, q) ||
      includesSearch(card.code, q) ||
      includesSearch(card.note, q) ||
      flatText(card.history).includes(q)
    );
  }

  if (status) cards = cards.filter(card => card.status === status);

  res.json({ total: cards.length, cards });
});


app.use(express.static(path.join(__dirname, "public")));
app.listen(PORT, () => {
  console.log(`World of Love v1 running: http://localhost:${PORT}`);
  console.log(`Front: http://localhost:${PORT}`);
  console.log(`Admin: http://localhost:${PORT}/admin`);
});
