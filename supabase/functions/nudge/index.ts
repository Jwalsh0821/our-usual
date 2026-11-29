// @ts-types="npm:@types/web-push@3.6.4"
import webpush from "npm:web-push@3.6.7";
import { createNudgeHandler } from "./handler.mjs";

function projectKey(collection: string, legacy: string) {
  return JSON.parse(Deno.env.get(collection) || "{}").default || Deno.env.get(legacy);
}

Deno.serve(createNudgeHandler({
  appOrigin: Deno.env.get("APP_ORIGIN"),
  supabaseUrl: Deno.env.get("SUPABASE_URL"),
  publicKey: projectKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY"),
  serviceKey: projectKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY"),
  vapid: {
    subject: Deno.env.get("VAPID_SUBJECT"),
    publicKey: Deno.env.get("VAPID_PUBLIC_KEY"),
    privateKey: Deno.env.get("VAPID_PRIVATE_KEY"),
  },
}, fetch, webpush.generateRequestDetails.bind(webpush)));
