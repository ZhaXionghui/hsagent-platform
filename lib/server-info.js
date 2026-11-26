// This fixed command only reads machine metadata. Remote output is parsed as
// data below; it is never evaluated or turned into a local command.
const script = String.raw`
export LC_ALL=C
emit() { printf '%s\t%s\n' "$1" "$2"; }
printf '%s\n' '__ZXH_SERVER_INFO_V1_BEGIN__'
emit hostname "$(hostname 2>/dev/null || uname -n 2>/dev/null)"
os=$(awk -F= '$1 == "PRETTY_NAME" { value = substr($0, index($0, "=") + 1); sub(/^"/, "", value); sub(/"$/, "", value); print value; exit }' /etc/os-release 2>/dev/null)
[ -n "$os" ] || os=$(uname -s 2>/dev/null)
emit os "$os"
emit kernel "$(uname -r 2>/dev/null)"
emit architecture "$(uname -m 2>/dev/null)"
emit username "$(id -un 2>/dev/null)"
emit cpuCount "$(getconf _NPROCESSORS_ONLN 2>/dev/null)"
emit memoryTotalBytes "$(awk '$1 == "MemTotal:" { printf "%.0f", $2 * 1024; exit }' /proc/meminfo 2>/dev/null)"
emit memoryAvailableBytes "$(awk '$1 == "MemAvailable:" { printf "%.0f", $2 * 1024; exit }' /proc/meminfo 2>/dev/null)"
disk=$(df -Pk / 2>/dev/null)
emit diskTotalBytes "$(printf '%s\n' "$disk" | awk 'NR > 1 { value = $(NF - 4) } END { if (value ~ /^[0-9]+$/) printf "%.0f", value * 1024 }' 2>/dev/null)"
emit diskAvailableBytes "$(printf '%s\n' "$disk" | awk 'NR > 1 { value = $(NF - 2) } END { if (value ~ /^[0-9]+$/) printf "%.0f", value * 1024 }' 2>/dev/null)"
emit uptimeSeconds "$(awk '{ print $1; exit }' /proc/uptime 2>/dev/null)"
printf '%s\n' '__ZXH_SERVER_INFO_V1_END__'
`;

// SSH runs a command through the remote user's shell. Quote the entire fixed
// script once so a non-sh login shell still delegates it correctly to sh.
export const SERVER_INFO_COMMAND = `LC_ALL=C sh -c '${script.replace(/'/g, `'\\''`)}'`;

const textFields = ['hostname', 'os', 'kernel', 'architecture', 'username'];
const numberFields = ['cpuCount', 'memoryTotalBytes', 'memoryAvailableBytes', 'diskTotalBytes', 'diskAvailableBytes', 'uptimeSeconds'];
const begin = '__ZXH_SERVER_INFO_V1_BEGIN__';
const end = '__ZXH_SERVER_INFO_V1_END__';

function invalidInfo() {
  return Object.assign(new Error('服务器基础信息响应无效，请重试。'), { code: 'invalid_server_info' });
}

function cleanText(value) {
  return value
    .replace(/\x1b\][\s\S]*?(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x1f\x7f-\x9f]/g, '')
    .trim().slice(0, 256) || null;
}

export function parseServerInfo(text) {
  if (typeof text !== 'string' || text.length > 64 * 1024) throw invalidInfo();
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const start = lines.indexOf(begin);
  const finish = lines.indexOf(end, start + 1);
  if (start < 0 || finish < 0 || lines.indexOf(begin, start + 1) >= 0) throw invalidInfo();
  const values = new Map();
  for (const line of lines.slice(start + 1, finish)) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const key = line.slice(0, tab);
    if (!textFields.includes(key) && !numberFields.includes(key)) continue;
    if (values.has(key)) throw invalidInfo();
    values.set(key, line.slice(tab + 1));
  }
  const result = {};
  for (const key of textFields) result[key] = cleanText(values.get(key) ?? '');
  for (const key of numberFields) {
    const raw = (values.get(key) ?? '').trim();
    const value = /^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw) ? Number(raw) : NaN;
    result[key] = Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER &&
      (key === 'uptimeSeconds' || Number.isSafeInteger(value)) && (key !== 'cpuCount' || value > 0) ? value : null;
  }
  if (!result.hostname && !result.kernel) throw invalidInfo();
  return result;
}
