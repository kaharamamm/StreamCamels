-- CamelBot live bitrate (version 1)
--
-- OBS cannot change the stream's bitrate from outside while live, but a script inside OBS can. CamelBot writes the
-- bitrate it wants to camelbot-bitrate.json next to this script; once a second this script hands it to the stream's
-- video encoder and writes what the encoder uses to camelbot-bitrate-status.json, so CamelBot sees it worked.
-- Only the bitrate changes. When the stream stops, OBS goes back to the bitrate in its settings at the next start.
--
-- Load it once in OBS: Tools > Scripts > + > this file (CamelBot copies it to its data\obs folder).

obs = obslua

local VERSION = 1
local request_file = ""
local status_file = ""
local last_seq = -1

function script_description()
  return "CamelBot: changes the stream bitrate while live when CamelBot asks (its panel, or the automatic lowering when the line struggles). Keep it loaded."
end

local function read_all(path)
  local f = io.open(path, "r")
  if f == nil then
    return nil
  end
  local text = f:read("*a")
  f:close()
  return text
end

local function write_status(streaming, bitrate)
  local f = io.open(status_file, "w")
  if f == nil then
    return
  end
  local b = "null"
  if bitrate ~= nil then
    b = tostring(bitrate)
  end
  f:write(string.format('{"v":%d,"at":%d,"streaming":%s,"bitrate":%s,"seq":%d}', VERSION, os.time(), tostring(streaming), b, last_seq))
  f:close()
end

function tick()
  local output = obs.obs_frontend_get_streaming_output()
  local streaming = false
  local bitrate = nil
  if output ~= nil then
    streaming = obs.obs_output_active(output)
    local encoder = obs.obs_output_get_video_encoder(output)
    if encoder ~= nil then
      local text = read_all(request_file)
      if text ~= nil then
        local seq = tonumber(string.match(text, '"seq"%s*:%s*(%d+)'))
        local want = tonumber(string.match(text, '"bitrate"%s*:%s*(%d+)'))
        if seq ~= nil and seq ~= last_seq then
          if want == nil then
            -- CamelBot has nothing to change (the stream ended).
            last_seq = seq
          elseif streaming and want >= 500 and want <= 50000 then
            local data = obs.obs_data_create()
            obs.obs_data_set_int(data, "bitrate", want)
            obs.obs_encoder_update(encoder, data)
            obs.obs_data_release(data)
            last_seq = seq
          end
        end
      end
      local settings = obs.obs_encoder_get_settings(encoder)
      if settings ~= nil then
        bitrate = obs.obs_data_get_int(settings, "bitrate")
        obs.obs_data_release(settings)
      end
    end
    obs.obs_output_release(output)
  end
  write_status(streaming, bitrate)
end

function script_load(settings)
  local dir = script_path()
  request_file = dir .. "camelbot-bitrate.json"
  status_file = dir .. "camelbot-bitrate-status.json"
  obs.timer_add(tick, 1000)
end

function script_unload()
  obs.timer_remove(tick)
end
