const label = "com.expense-ledger.invoice-automation";
const logDirectory = `${Deno.env.get("HOME")}/Library/Logs/ExpenseLedger`;
const domain = `gui/${Deno.uid()}`;

const result = await new Deno.Command("/bin/launchctl", {
  args: ["print", `${domain}/${label}`],
  stdout: "piped",
  stderr: "piped",
}).output();
const output = new TextDecoder().decode(result.stdout);
const error = new TextDecoder().decode(result.stderr).trim();

console.log(`LaunchAgent: ${label}`);
console.log(`Domain: ${domain}`);
if (result.success) {
  for (const line of output.split("\n")) {
    if (/^\s*(state|runs|last exit code|path)\s*=/.test(line)) {
      console.log(line.trim());
    }
  }
  const triggerIndex = output.indexOf("event triggers = {");
  if (triggerIndex >= 0) {
    const trigger = output.slice(triggerIndex).split("\n").find((line) =>
      line.includes('"Hour"')
    );
    if (trigger) console.log(`trigger ${trigger.trim()}`);
  }
} else {
  console.log(`launchctl 查詢失敗：${error || `exit ${result.code}`}`);
}

for (const name of ["schedule.log", "schedule-error.log"]) {
  const path = `${logDirectory}/${name}`;
  try {
    const info = await Deno.stat(path);
    console.log(
      `${name}: modified=${
        info.mtime?.toISOString() || "unknown"
      }, bytes=${info.size}`,
    );
  } catch (cause) {
    if (cause instanceof Deno.errors.NotFound) console.log(`${name}: 尚未建立`);
    else throw cause;
  }
}

try {
  const state = JSON.parse(
    await Deno.readTextFile(
      new URL(
        "../test-fixtures/private/automation/schedule-state.json",
        import.meta.url,
      ),
    ),
  );
  console.log(
    `last successful sync: ${
      state.lastSuccessAt || state.lastSuccessDate || "unknown"
    }`,
  );
} catch (cause) {
  if (cause instanceof Deno.errors.NotFound) {
    console.log("last successful sync: 尚無紀錄");
  } else console.log(`last successful sync: 無法讀取（${cause.message}）`);
}

console.log(`log directory: ${logDirectory}`);
