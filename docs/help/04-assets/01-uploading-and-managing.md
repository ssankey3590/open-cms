# Uploading and managing files

## Uploading

Open **Assets** and select **Upload files**, or drag files onto the library. You can also upload
straight from an image or file field in an entry.

Accepted files:

- **Images**: PNG, JPEG, WebP, GIF and AVIF.
- **Video**: MP4 and WebM.
- **Audio**: MP3, OGG and WAV.
- **Documents**: PDF, Word, Excel, PowerPoint, text and CSV files.

Files can be up to 25 MB each. Every upload is checked against its actual binary content, so a
damaged or mislabelled file is refused immediately. SVG and HTML files aren't accepted.

## Finding files

Use **Search files**, **Filter by tag**, and **Show** (all, images, videos, audio or documents) to
narrow the list. To sort files into nested folders and show one folder at a time, see
[Folders](02-folders.md).

## A file's details

Select a file to open its details:

- **Title**: how the file is named in the app and in documents.
- **Alt text**: describes an image for people who can't see it. Websites use it too, so fill it in
  for every image.
- **Focal point** (images): click anywhere on the image preview to mark the subject. When a website
  requests a cropped size (`fit=cover` with width and height), the crop centers on the focal point
  instead of cutting off the subject.
- **Tags, Credit and Copyright**: organize assets with tags and record attribution or rights
  information, returned in the Delivery API and GraphQL.
- **Replace file** swaps in a new version (same kind) and keeps everything that uses it pointing at
  it.
- **Download** gets the file.
- **Used in** lists the entries that use the file.

## Asset Trash and deleting

A file that **published** content uses can't be deleted: unpublish those entries first. Deleting any
other file moves it to the **Asset Trash** (switch to **Trash** at the top of the Assets tab), where
it stays for 30 days before being purged automatically.

- **Restore** brings a trashed file back to the library (available to uploaders for their own files,
  and to editors and above).
- **Delete forever** and **Empty trash** remove files permanently (editors and above).
