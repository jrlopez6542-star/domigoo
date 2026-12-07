import assert from "node:assert/strict";
import { test } from "node:test";
import { addStatusBarInset } from "./with-status-bar-inset.js";

const template = `package com.domigoo.movil

import android.os.Build
import android.os.Bundle

import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    setTheme(R.style.AppTheme);
    super.onCreate(null)
  }

  override fun getMainComponentName(): String = "main"
}
`;

test("R11: agrega el ajuste tras super.onCreate, con imports, una sola vez", () => {
  const out = addStatusBarInset(template);
  assert.match(out, /super\.onCreate\(null\)\n {4}keepContentBelowStatusBar\(\)/);
  assert.match(out, /import androidx\.core\.view\.WindowInsetsCompat/);
  assert.match(out, /private fun keepContentBelowStatusBar\(\)/);
  assert.equal(addStatusBarInset(out), out);
  assert.equal(out.match(/private fun keepContentBelowStatusBar/g)?.length, 1);
});

test("R11: rechaza un archivo que no es MainActivity", () => {
  assert.throws(() => addStatusBarInset("class Otra {}"));
  assert.throws(() => addStatusBarInset("class MainActivity {}"));
});
