-- Owner: API Platform team.
-- Renders the declarative Kong config from kong.template.yml and the environment variables.
--
-- Usage: luajit render.lua <template> <output>
--
-- Template syntax (line based, so the YAML stays readable):
--   ${VAR}              value of VAR, escaped for a YAML double-quoted string. Error if VAR is unset or empty.
--   ${VAR:-default}     value of VAR, or the default when VAR is unset or empty.
--   ${int:VAR:-1200}    value of VAR as a non-negative integer (error if it is not one).
--   ${list:VAR:-a,b}    comma list as quoted YAML flow items: "a", "b"
--   ${url:VAR}          an http(s) URL without a trailing slash (error if it is not one).
--   #@if <cond> / #@else / #@endif   keep or drop the lines in between. Blocks can nest.
--   #@include <section>  insert that section of each fragment file in GATEWAY_ROUTES_DIR (default: routes.d next
--                       to the template), in file-name order. A fragment file has sections that start with
--                       "#@section <name>" and uses the same syntax. A compose overlay mounts a fragment there
--                       (demos/<id>/gateway.yml), so its services and routes exist only when the demo is on.
-- Conditions (prefix "!" negates):
--   services:<group>    the API group goes to the services of this environment
--   virtual:<group>     the API group goes to the mobile-api virtual service
--   any-virtual         at least one API group goes to the virtual service
--   env:VAR=value       VAR (empty when unset) equals value
--   env:VAR!=value      VAR (empty when unset) does not equal value
-- Put each plain ${...} placeholder inside double quotes in the template.
-- Comment lines (first character "#") are copied without placeholder substitution.

local GROUPS = { "auth", "vehicles", "charging", "aftersales", "alerts" }

local function fail(msg)
  io.stderr:write("render: error: " .. msg .. "\n")
  os.exit(2)
end

local function trim(s)
  return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function env(name)
  local v = os.getenv(name)
  if v == nil then return "" end
  return trim(v)
end

local function split_list(s)
  local out = {}
  for item in s:gmatch("[^,]+") do
    item = trim(item)
    if item ~= "" then out[#out + 1] = item end
  end
  return out
end

-- Group modes ---------------------------------------------------------------

local known = {}
for _, g in ipairs(GROUPS) do known[g] = true end

local mode = env("GATEWAY_MODE")
if mode == "" then mode = "services" end
if mode ~= "services" and mode ~= "virtual" then
  fail("GATEWAY_MODE must be 'services' or 'virtual', not '" .. mode .. "'")
end

local care_mode = env("CARE_API_MODE")
if care_mode ~= "" and care_mode ~= "services" and care_mode ~= "virtual" then
  fail("CARE_API_MODE must be 'services' or 'virtual', not '" .. care_mode .. "'")
end

local requested = split_list(env("GATEWAY_VIRTUAL_GROUPS"))
for _, g in ipairs(requested) do
  if not known[g] then
    fail("GATEWAY_VIRTUAL_GROUPS has the unknown group '" .. g .. "'. Known groups: " .. table.concat(GROUPS, ", "))
  end
end

local group_mode = {}
for _, g in ipairs(GROUPS) do group_mode[g] = "services" end
if mode == "virtual" then
  if #requested == 0 then
    for _, g in ipairs(GROUPS) do group_mode[g] = "virtual" end
  else
    for _, g in ipairs(requested) do group_mode[g] = "virtual" end
  end
elseif #requested > 0 then
  io.stderr:write("render: warning: GATEWAY_VIRTUAL_GROUPS is ignored because GATEWAY_MODE=services\n")
end

local any_virtual = false
for _, g in ipairs(GROUPS) do
  if group_mode[g] == "virtual" then any_virtual = true end
end

if any_virtual then
  local u = env("VIRTUAL_MOBILE_API_URL")
  if u == "" then
    fail("GATEWAY_MODE=virtual needs VIRTUAL_MOBILE_API_URL (the mobile-api virtual service base URL)")
  end
end

-- Placeholders --------------------------------------------------------------

local function yaml_escape(s)
  s = s:gsub("\\", "\\\\"):gsub('"', '\\"')
  s = s:gsub("[%c]", function(c) return string.format("\\x%02x", c:byte()) end)
  return s
end

local function resolve(expr, lineno)
  local kind, rest = expr:match("^(%a+):(.*)$")
  if kind ~= "int" and kind ~= "list" and kind ~= "url" then
    kind, rest = "str", expr
  end
  local name, default = rest:match("^([%w_]+):%-(.*)$")
  if not name then
    name = rest:match("^([%w_]+)$")
  end
  if not name then fail(lineno .. ": bad placeholder ${" .. expr .. "}") end
  local value = env(name)
  if value == "" then value = default or "" end
  if value == "" then fail(lineno .. ": the variable " .. name .. " is not set") end

  if kind == "int" then
    if not value:match("^%d+$") then fail(name .. " must be a non-negative integer") end
    return value
  elseif kind == "list" then
    local items = {}
    for _, item in ipairs(split_list(value)) do items[#items + 1] = '"' .. yaml_escape(item) .. '"' end
    if #items == 0 then fail(name .. " must have at least one item") end
    return table.concat(items, ", ")
  elseif kind == "url" then
    if not value:match("^https?://[^/%s]+") then fail(name .. " must be an http:// or https:// URL") end
    value = value:gsub("/+$", "")
    return yaml_escape(value)
  end
  return yaml_escape(value)
end

-- Conditions ----------------------------------------------------------------

local function eval(cond, lineno)
  local negate = false
  if cond:sub(1, 1) == "!" then negate, cond = true, cond:sub(2) end
  local result
  local g = cond:match("^services:([%w%-]+)$")
  if g then
    if not known[g] then fail(lineno .. ": unknown group " .. g) end
    result = group_mode[g] == "services"
  end
  g = cond:match("^virtual:([%w%-]+)$")
  if g then
    if not known[g] then fail(lineno .. ": unknown group " .. g) end
    result = group_mode[g] == "virtual"
  end
  if cond == "any-virtual" then result = any_virtual end
  local var, op, val = cond:match("^env:([%w_]+)(!?=)(.*)$")
  if var then
    if op == "=" then result = env(var) == val else result = env(var) ~= val end
  end
  if result == nil then fail(lineno .. ": unknown condition '" .. cond .. "'") end
  if negate then return not result end
  return result
end

-- Render --------------------------------------------------------------------

local template_path, output_path = arg[1], arg[2]
if not template_path or not output_path then fail("usage: luajit render.lua <template> <output>") end

local function read_lines(path)
  local h = io.open(path, "r")
  if not h then fail("cannot read " .. path) end
  local t = {}
  for l in h:lines() do t[#t + 1] = l end
  h:close()
  return t
end

local routes_dir = env("GATEWAY_ROUTES_DIR")
if routes_dir == "" then routes_dir = (template_path:match("^(.*)/[^/]*$") or ".") .. "/routes.d" end

local function fragment_files()
  local files = {}
  local p = io.popen('ls -1 "' .. routes_dir .. '" 2>/dev/null')
  if p then
    for name in p:lines() do
      if name:match("%.ya?ml$") then files[#files + 1] = routes_dir .. "/" .. name end
    end
    p:close()
  end
  table.sort(files)
  return files
end

-- The lines to render: the template, with each "#@include <section>" replaced by that section of every fragment.
local src = {}     -- each entry: { text, "file:line" }
local fragments = {}
for i, line in ipairs(read_lines(template_path)) do
  local section = line:match("^%s*#@include%s+(%S+)%s*$")
  if section then
    for _, f in ipairs(fragment_files()) do
      local current
      local name = f:match("([^/]+)$")
      fragments[name] = true
      for j, fl in ipairs(read_lines(f)) do
        local s = fl:match("^%s*#@section%s+(%S+)%s*$")
        if s then
          current = s
        elseif current == section then
          src[#src + 1] = { fl, name .. ":" .. j }
        end
      end
    end
  else
    src[#src + 1] = { line, "line " .. i }
  end
end

local out = {}
local stack = {}   -- each entry: { parent_active, this_branch_active }
local active = true

for _, entry in ipairs(src) do
  local line, lineno = entry[1], entry[2]
  local directive, cond = line:match("^%s*#@(%a+)%s*(.-)%s*$")
  if directive == "if" then
    stack[#stack + 1] = { active, active and eval(cond, lineno) }
    active = stack[#stack][2]
  elseif directive == "else" then
    local top = stack[#stack]
    if not top then fail(lineno .. ": #@else without #@if") end
    top[2] = top[1] and not top[2]
    active = top[2]
  elseif directive == "endif" then
    local top = table.remove(stack)
    if not top then fail(lineno .. ": #@endif without #@if") end
    active = top[1]
  elseif directive then
    fail(lineno .. ": unknown directive #@" .. directive)
  elseif active and line:match("^%s*#") then
    out[#out + 1] = line   -- YAML comment: no placeholders
  elseif active then
    out[#out + 1] = line:gsub("%${([^}]+)}", function(expr) return resolve(expr, lineno) end)
  end
end
if #stack > 0 then fail("missing #@endif at the end of " .. template_path) end

local modes = {}
for _, g in ipairs(GROUPS) do modes[#modes + 1] = g .. "=" .. group_mode[g] end
local names = {}
for n in pairs(fragments) do names[#names + 1] = n end
table.sort(names)
local summary = "GATEWAY_MODE=" .. mode .. " groups: " .. table.concat(modes, " ")
  .. " routes.d: " .. (#names > 0 and table.concat(names, ", ") or "none")

local wh = io.open(output_path, "w")
if not wh then fail("cannot write " .. output_path) end
wh:write("# Rendered from " .. template_path .. ". Do not edit.\n# " .. summary .. "\n")
wh:write(table.concat(out, "\n"), "\n")
wh:close()

io.stderr:write("render: " .. summary .. (any_virtual and " (virtual service URL: set)" or "") .. "\n")
