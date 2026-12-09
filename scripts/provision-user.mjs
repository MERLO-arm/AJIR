#!/usr/bin/env node
/**
 * Script one-shot de création ou de rotation de mot de passe utilisateur AJIR Cameroun dans D1.
 * Génère un mot de passe aléatoire haute entropie, calcule le hash PBKDF2-SHA256 (100 000 itérations)
 * strictement compatible avec src/lib/crypto.ts, exécute wrangler d1 execute, et affiche le mot de passe
 * UNE SEULE FOIS sur stdout.
 *
 * Exemples :
 *   node scripts/provision-user.mjs --username elizabeth --role FINANCE_ADMIN --first-name "Élizabeth" --last-name "Bineli" --email "finance@ajir-cameroun.com" --remote
 *   node scripts/provision-user.mjs --username elizabeth --rotate --remote
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DB_NAME = "ajir-cameroun-db";
const ALLOWED_ROLES = new Set(["TECH_ADMIN", "FINANCE_ADMIN", "CHECKIN_OPERATOR"]);
const USERNAME_REGEX = /^[a-z0-9._-]{3,40}$/;

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "rotate" || key === "remote" || key === "local" || key === "help") {
      args[key] = true;
    } else if (i + 1 < argv.length) {
      args[key] = argv[++i];
    }
  }
  return args;
}

function sqlLiteral(val) {
  return `'${String(val ?? "").replace(/'/g, "''")}'`;
}

function generateStrongPassword(length = 20) {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%*-_+=";
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(upper.length)],
    lower[crypto.randomInt(lower.length)],
    digits[crypto.randomInt(digits.length)],
    symbols[crypto.randomInt(symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join("");
}

function hashPbkdf2Sha256(password) {
  const iterations = 100_000;
  const salt = crypto.randomBytes(16);
  const derived = crypto.pbkdf2Sync(password, salt, iterations, 32, "sha256");
  return `pbkdf2_sha256$${iterations}$${salt.toString("hex")}$${derived.toString("hex")}`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.username) {
    console.log(
      "Usage:\n" +
        "  Creation : node scripts/provision-user.mjs --username <id> --role <FINANCE_ADMIN|TECH_ADMIN|CHECKIN_OPERATOR> [--first-name <..>] [--last-name <..>] [--email <..>] [--remote|--local]\n" +
        "  Rotation : node scripts/provision-user.mjs --username <id> --rotate [--remote|--local]"
    );
    process.exit(args.help ? 0 : 1);
  }

  const username = String(args.username).trim().toLowerCase();
  if (!USERNAME_REGEX.test(username)) {
    console.error("Erreur : --username doit respecter ^[a-z0-9._-]{3,40}$.");
    process.exit(1);
  }

  const isRemote = Boolean(args.remote) && !args.local;
  const modeFlag = isRemote ? "--remote" : "--local";
  const rotateOnly = Boolean(args.rotate);
  const nowMs = Date.now();
  const password = generateStrongPassword(20);
  const passwordHash = hashPbkdf2Sha256(password);

  const wranglerBin = path.resolve(process.cwd(), "node_modules/wrangler/bin/wrangler.js");
  if (!fs.existsSync(wranglerBin)) {
    console.error(`Wrangler introuvable à ${wranglerBin}. Lancez npm install d'abord.`);
    process.exit(1);
  }

  function executeD1Sql(sqlText) {
    const tmpFile = path.join(
      os.tmpdir(),
      `ajir-user-${username}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}.sql`
    );
    try {
      fs.writeFileSync(tmpFile, sqlText, { encoding: "utf8", mode: 0o600 });
      const rawOut = execFileSync(
        process.execPath,
        [wranglerBin, "d1", "execute", DB_NAME, modeFlag, "--file", tmpFile, "--json"],
        {
          encoding: "utf8",
          env: { ...process.env, CI: "true" },
        }
      );
      const match = rawOut.match(/^\[/m);
      const jsonStart = match ? match.index : rawOut.indexOf("[");
      if (jsonStart < 0) return null;
      try {
        return JSON.parse(rawOut.slice(jsonStart));
      } catch {
        return null;
      }
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  if (rotateOnly) {
    const updateRes = executeD1Sql(
      `UPDATE users SET password_hash = ${sqlLiteral(passwordHash)}, updated_at = ${nowMs} WHERE username = ${sqlLiteral(username)};`
    );
    const updatedChanges = Number(updateRes?.[0]?.meta?.changes ?? -1);
    if (updatedChanges !== 1) {
      console.error(
        `Erreur : aucune ligne mise à jour pour '${username}' (meta.changes=${updatedChanges}).`
      );
      process.exit(1);
    }
    executeD1Sql(
      `DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE username = ${sqlLiteral(username)});`
    );
  } else {
    const role = String(args.role || "").trim().toUpperCase();
    if (!ALLOWED_ROLES.has(role)) {
      console.error("Erreur : --role requis (TECH_ADMIN, FINANCE_ADMIN ou CHECKIN_OPERATOR).");
      process.exit(1);
    }
    const firstName = String(args["first-name"] || "").trim();
    const lastName = String(args["last-name"] || "").trim();
    const email = String(args.email || "").trim().toLowerCase();
    const phone = String(args.phone || "").trim();

    executeD1Sql(`INSERT INTO users (
  username, password_hash, first_name, last_name, email, phone,
  role, is_superuser, is_active, totp_secret, is_2fa_enabled, last_totp_step,
  created_at, updated_at
) VALUES (
  ${sqlLiteral(username)}, ${sqlLiteral(passwordHash)}, ${sqlLiteral(firstName)}, ${sqlLiteral(lastName)},
  ${sqlLiteral(email)}, ${sqlLiteral(phone)}, ${sqlLiteral(role)}, 0, 1, '', 0, 0, ${nowMs}, ${nowMs}
);`);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        action: rotateOnly ? "rotate" : "create",
        target: isRemote ? "remote" : "local",
        username,
        generated_password_once: password,
      },
      null,
      2
    )
  );
}

main();
