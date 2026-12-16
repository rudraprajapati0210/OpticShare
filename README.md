# OpticShare

Transfer a file between two devices using a screen and a camera. The sender loops through QR codes. The receiver can join halfway through, collect missing chunks across loops and verify the original file before offering a download.

**[Open the standalone file](index.html)** and select **Download raw file** on GitHub. Save a copy on both devices. Everything the app needs is in that file, including the QR encoder and decoder.

## Send a file

1. Open the saved file in a browser on both devices. On the sender, choose **Send** and select a file up to **5 MiB**.
2. On the other device, choose **Receive** and allow camera access. Fit the entire white square in the guides.
3. Watch the collected byte count. Keep both screens active until **File verified** appears, then select **Download**. Leaving the receiver clears its in-memory progress.

Some browsers block the camera on local files. Open the app in a full browser on HTTPS or localhost if necessary. The transfer itself uses no network connection.

## Tune the transfer

| Control | Starting point | When to change it |
| --- | --- | --- |
| Speed | 8 fps | Try 5 fps if the camera misses codes. Increase it when the byte count climbs steadily. |
| Chunk size | 200 bytes | Larger chunks reduce frame count but produce denser codes. Changing this starts a new session, so reset the receiver. |
| Chunks per QR | 1 | Try 2 or 4 for a sharp image. Return to 1 if scanning stalls. Progress is preserved. |
| Error correction | L | Higher levels help with damaged codes but increase density. H limits each QR to 900 payload bytes. |

**Seeing only the filename?** The camera has read the file details. Switch to one chunk per QR, raise screen brightness, reduce glare and move closer while keeping the white border visible.

**Stuck near the end?** Enter the first missing ID shown on the receiver in **Jump to chunk ID** on the sender. Select **Show chunk and pause**, then **Play** after the receiver collects it.

## Recovery and privacy

Each frame carries a session ID and a CRC. The receiver ignores duplicate chunks and other sessions. Standard mode adds two repair codes per group of up to eight chunks. With both repair codes, the receiver can reconstruct two missing chunks in that group. Losing a four-chunk QR may require another loop. Optional **Fountain mode** sends seeded XOR combinations instead.

OpticShare uses deflate when it reduces the file size, then checks the reconstructed original with SHA-256 or a CRC32 fallback. These checks detect corruption. Anyone who can see the codes can copy the file. Only open files from a trusted source.

## Development

The committed HTML runs directly. To change it, edit the browser-compatible sources in [src](src) and rebuild with Bun 1.4.5.

```sh
bun install --frozen-lockfile
bun run build
bun test
```

Stage the regenerated HTML with the source changes. Run `bun run check` to rebuild, test and compare the result with the staged file.

The [tests](tests/transfer.test.ts) exercise rendered QR codes, simulated camera input, mid-loop joins, recovery, integrity failures and download bytes. For a physical check, send files of 5 KiB, 100 KiB and 1 MiB between a laptop and a phone. Briefly cover the lens and compare each download with its original. The browser console also supports `await opticTest()`.

## Third-party code

The HTML embeds [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT) and [jsQR](https://github.com/cozmo/jsQR) 1.4.0 (Apache-2.0). Their license notices are included in the file. No separate license is granted for the original app code.
