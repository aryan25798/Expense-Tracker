import assert from "node:assert/strict";
import test from "node:test";

// Pure unit tests for mobile offline sync backoff, currency formatting, and window limits
function nextBackoffSeconds(retryCount) {
  return Math.min(300, Math.pow(2, Math.min(retryCount, 8)) * 5);
}

function formatCompactINR(amount) {
  return `₹${Math.abs(amount).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

test("exponential backoff grows and caps cleanly at 300s", () => {
  assert.equal(nextBackoffSeconds(0), 5);
  assert.equal(nextBackoffSeconds(1), 10);
  assert.equal(nextBackoffSeconds(3), 40);
  assert.equal(nextBackoffSeconds(10), 300);
});

test("INR formatting handles decimals and grouping", () => {
  assert.equal(formatCompactINR(125000.5), "₹1,25,000.50");
  assert.equal(formatCompactINR(0), "₹0.00");
});
