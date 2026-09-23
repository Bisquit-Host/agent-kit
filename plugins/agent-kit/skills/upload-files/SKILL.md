---
name: upload-files
description: Upload local files or folders to a Bisquit game server with a resumable uploader. Use for plugins, mods, worlds, modpacks, configs or any file the operator has on this machine, especially binaries and large files.
---

# Upload files

Use this when the operator wants a file or folder from this machine on their server. For small text files you can write directly with `write_file`; everything else goes through this uploader, which resumes interrupted uploads instead of starting over.

## Workflow

1. Resolve the server and destination directory. Confirm the local paths exist; never guess them.
2. Call the MCP tool `get_file_upload_url` with `server` and `directory`. The URL is valid for 15 minutes and must not be shown to the operator or stored.
3. Run the bundled script with Node 20 or newer, quoting the URL:

   ```sh
   node scripts/upload.mjs '<url>' path/to/file.jar path/to/folder
   ```

   `scripts/upload.mjs` is relative to this skill's directory. Files land in `directory` under their own name; folders keep their structure under their own name.
4. Read the JSON line the script prints on stdout:
   - `ok: true`: `uploaded` lists sent files and `skipped` files that already finished in an earlier run.
   - exit code 3 and `expired: true`: get a fresh URL with `get_file_upload_url` and rerun the exact same command. Finished files are skipped and partial files resume from the server's committed offset.
   - any other failure: report `error` and the `remaining` files.
5. Verify with `list_files` on the destination. Restart the server when the upload changes plugins, mods or the server jar.

## Notes

- Uploads go straight to the server's node, so large files do not pass through the panel.
- Uploading over an existing file replaces it. Check the destination first when the operator may want to keep the old file, and delete outdated plugin or mod jars rather than leaving two versions.
- The operator's panel permissions still apply; a rejected upload usually means the account cannot create files on that server.
