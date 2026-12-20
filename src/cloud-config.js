/* ==========================================
   APEX 5.6 — CLOUD CONFIGURATION

   Fill these in after creating your Supabase project (docs/CLOUD-SETUP.md).
   Left empty, APEX works exactly as before: everything stays on the device
   and Settings shows that cloud features are not set up.

   ONLY PUBLIC VALUES BELONG HERE. This file ships inside the app.
     supabaseUrl      Project Settings → API → Project URL
     supabaseAnonKey  Project Settings → API → anon / public key
                      (safe to publish: every table is protected by
                      row-level security, and players can only write through
                      the checked functions in supabase/apex-schema.sql)
     pyqDriveApiKey   a Google Cloud API key RESTRICTED to the Google Drive
                      API, used only to download PYQ PDFs that are already
                      shared as "Anyone with the link can view"

   NEVER put the Supabase service_role key, a database password, or any
   Google OAuth secret in this file.
   ========================================== */
window.APEX_CLOUD_CONFIG = {
  supabaseUrl: "https://mziwvghgiapnxwolofxx.supabase.co",
  supabaseAnonKey: "sb_publishable_btkKgvAXLTHFR8rmTKuEPw_l7d5XS2k",
  pyqDriveApiKey: "AIzaSyC4GMoExhzhBdQ326ZlJzWVkjHBiKfg6l8",
  /* {id} = Drive file id, {key} = pyqDriveApiKey */
  pyqDownloadUrl: "https://www.googleapis.com/drive/v3/files/{id}?alt=media&key={key}"
};
