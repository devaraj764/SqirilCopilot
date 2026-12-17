import "./helpers.mjs"
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { siteName, pathForSite } from "../packages/core/lib/browser/upload.js"
const UUID = "90e23396-1624-495c-910c-75a33f2e7b93"

test("the site sees the real file name, not the id Sqiril stores it under", () => {
  assert.equal(siteName(`/x/chat-files/c1/${UUID}-DevaRaju_Maddhu_Resume_FDE_v3.docx`), "DevaRaju_Maddhu_Resume_FDE_v3.docx")
  assert.equal(siteName("/x/resume.docx"), "resume.docx", "a name with no id is left alone")
  assert.equal(siteName(`/x/${UUID}`), UUID, "an id with no name after it is not cut")
  assert.equal(siteName("/x/12345678-aaaa-4bbb-8ccc-1234567890ab-1-2-3.txt"), "1-2-3.txt", "only the id is cut, dashes in the name stay")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sqiril-un-")), stored = path.join(dir, `${UUID}-Resume v3.docx`)
  fs.writeFileSync(stored, "the bytes")
  const given = pathForSite(stored)
  assert.equal(path.basename(given), "Resume v3.docx"); assert.notEqual(given, stored); assert.equal(fs.readFileSync(given, "utf8"), "the bytes", "same content")
  assert.equal(fs.existsSync(stored), true, "the stored file is untouched"); assert.equal(fs.statSync(given).mode & 0o077, 0, "private copy")
  assert.equal(fs.existsSync(given), true, "kept: the browser reads it when the page sends it")
  const plain = path.join(dir, "plain.txt"); fs.writeFileSync(plain, "x"); assert.equal(pathForSite(plain), plain, "no copy when the name is already the real one")
  // copies older than a day are swept the next time one is made
  const root = path.dirname(path.dirname(given)), old = path.join(root, "old-copy"); fs.mkdirSync(old); fs.writeFileSync(path.join(old, "a.txt"), "x"); const t = new Date(Date.now() - 2 * 24 * 3600 * 1000); fs.utimesSync(old, t, t)
  pathForSite(stored); assert.equal(fs.existsSync(old), false, "an old copy is removed"); assert.equal(fs.existsSync(given), true, "a new one is kept")
  fs.rmSync(dir, { recursive: true, force: true })
  assert.match(fs.readFileSync(new URL("../packages/core/lib/browser/upload.js", import.meta.url), "utf8"), /pathForSite\(filePath0\)/, "uploadFile gives the browser that path")
})
