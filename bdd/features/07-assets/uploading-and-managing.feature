Feature: Uploading and managing files
  The Assets tab is the project's file library: images for entries and documents, and files
  such as PDFs to link to. Every upload is checked against the type it claims to be, so a
  damaged or disguised file is refused then, and nothing uploaded can ever run as a web page.
  Websites show files through signed URLs that need no login.

  Background:
    Given a project "Brochure" with members:
      | name           | role       |
      | Olive Owner    | owner      |
      | Ada Author     | author     |
      | Arthur Author  | author     |
      | Eddie Editor   | editor     |
      | Sam Subscriber | subscriber |
    And the project has a content type "Article" with fields:
      | uid   | name  | type  | required | options             |
      | title | Title | text  | yes      |                     |
      | photo | Photo | asset |          | { "kind": "image" } |

  Scenario: Uploading an image records its size, named after the file
    When "Ada Author" uploads "Team photo.png", 640 by 480 pixels
    Then the request succeeds with status 201
    And the response contains:
      """
      { "filename": "Team photo.png", "title": "Team photo", "alt": "", "kind": "image", "contentType": "image/png", "width": 640, "height": 480, "version": 1 }
      """
    And the response's "publicUrl" is the public URL of "Team photo.png"

  Scenario Outline: Accepted files
    When "Ada Author" uploads "<file>"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "kind": "<kind>", "contentType": "<type>" }
      """

    Examples:
      | file           | kind     | type                                                                    |
      | photo.jpg      | image    | image/jpeg                                                              |
      | banner.webp    | image    | image/webp                                                              |
      | spinner.gif    | image    | image/gif                                                               |
      | handbook.pdf   | document | application/pdf                                                         |
      | letter.docx    | document | application/vnd.openxmlformats-officedocument.wordprocessingml.document |
      | figures.xlsx   | document | application/vnd.openxmlformats-officedocument.spreadsheetml.sheet       |
      | notes.txt      | document | text/plain                                                              |
      | prices.csv     | document | text/csv                                                                |

  Scenario: A generic type is read from the file name's extension
    When "Ada Author" uploads "Report.pdf" declared as "application/octet-stream", holding "a PDF"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "kind": "document", "contentType": "application/pdf" }
      """

  Scenario Outline: The content must be what the file claims to be
    When "Ada Author" uploads "<file>" declared as "<type>", holding "<content>"
    Then the request is refused with status 400
    And the error message contains "<error>"

    Examples:
      | file        | type                                                                    | content               | error                                  |
      | logo.svg    | image/svg+xml                                                           | an SVG drawing        | That kind of file can't be uploaded    |
      | page.html   | text/html                                                               | an HTML page          | That kind of file can't be uploaded    |
      | photo.png   | image/png                                                               | plain text            | The file isn't a valid PNG image       |
      | photo.jpg   | image/jpeg                                                              | a PNG image           | The file isn't a JPEG image            |
      | photo.png   | image/png                                                               | a damaged PNG image   | The PNG image is damaged               |
      | report.pdf  | application/pdf                                                         | plain text            | The file isn’t a valid PDF             |
      | letter.docx | application/vnd.openxmlformats-officedocument.wordprocessingml.document | a PDF                 | The file isn’t a valid Word document   |
      | notes.txt   | text/plain                                                              | Windows-encoded text  | Text files must be UTF-8               |
      | notes.txt   | text/plain                                                              | text with a null byte | The file isn’t a text file             |

  Scenario: Subscribers can't upload
    When "Sam Subscriber" uploads "team.png"
    Then the request is refused with status 403

  Scenario: Finding files by name and kind, newest first
    Given "Ada Author" has uploaded the file "logo.png"
    And "Ada Author" has uploaded the file "handbook.pdf"
    And "Ada Author" has uploaded the file "Hand-drawn map.png"
    When "Sam Subscriber" searches the files for "HAND"
    Then the files listed are:
      | filename           |
      | Hand-drawn map.png |
      | handbook.pdf       |
    When "Sam Subscriber" shows only the images among the files
    Then the files listed are:
      | filename           |
      | Hand-drawn map.png |
      | logo.png           |

  Scenario: Title and alt text
    Given "Ada Author" has uploaded the file "team.png"
    When "Ada Author" gives "team.png" the title "Our team" and the alt text "Six people on the office steps"
    Then the request succeeds
    And the response contains:
      """
      { "title": "Our team", "alt": "Six people on the office steps", "filename": "team.png" }
      """
    When "Ada Author" gives "team.png" the title "  " and the alt text ""
    Then the request is refused with status 400

  Scenario: Files are served so they can never run as a page
    Given "Ada Author" has uploaded the file "team.png"
    And "Ada Author" has uploaded the file "handbook.pdf"
    When "Sam Subscriber" downloads "team.png"
    Then the request succeeds
    And the response has the header "Content-Disposition" containing "inline"
    And the response has the header "X-Content-Type-Options" containing "nosniff"
    And the response has the header "Content-Security-Policy" containing "default-src 'none'; sandbox"
    When "Sam Subscriber" downloads "handbook.pdf"
    Then the response has the header "Content-Disposition" containing "attachment"
    And the response has the header "Content-Type" containing "application/pdf"

  Scenario: Websites load files from signed URLs without signing in
    Given "Ada Author" has uploaded the file "team.png"
    When a website loads the public URL of "team.png"
    Then the file received is a png image of 64 by 48 pixels
    And the response has the header "Access-Control-Allow-Origin" containing "*"
    And the response has the header "Cache-Control" containing "public, max-age=31536000, immutable"
    And the response has the header "X-Content-Type-Options" containing "nosniff"
    And the response has the header "Content-Security-Policy" containing "sandbox"
    When a website loads the public URL of "team.png" with a forged signature
    Then the request is refused with status 404

  Scenario: Images are resized and converted on request
    Given "Ada Author" has uploaded the file "hero.png", 400 by 300 pixels
    When a website loads the public URL of "hero.png" resized with "w=100&format=webp"
    Then the file received is a webp image of 100 by 75 pixels
    When "Ada Author" downloads "hero.png" resized with "w=50&h=50&fit=cover&format=jpeg"
    Then the file received is a jpeg image of 50 by 50 pixels
    When a website loads the public URL of "hero.png" resized with "w=99999"
    Then the request is refused with status 400
    And the error message contains "Width and height must be whole numbers from 1 to 4000"

  Scenario: Replacing a file makes a new version with a new URL
    Given "Ada Author" has uploaded the file "team.png"
    When "Ada Author" replaces the file "team.png" with "team-2026.png"
    Then the request succeeds
    And the response contains:
      """
      { "filename": "team-2026.png", "version": 2, "width": 10, "height": 10 }
      """
    When a website loads the public URL "team.png" had before it was replaced
    Then the request is refused with status 404
    When a website loads the public URL of "team.png"
    Then the file received is a png image of 10 by 10 pixels

  Scenario: An image is replaced by an image, a document by a document
    Given "Ada Author" has uploaded the file "team.png"
    When "Ada Author" replaces the file "team.png" with "handbook.pdf"
    Then the request is refused with status 400
    And the error message contains "Replace an image with another image"

  Scenario: The details list the entries that use the file
    Given "Ada Author" has uploaded the file "team.png"
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Launch", "photo": "{var:team.png}" }
      """
    And the entry "Launch" has been published to "production"
    When "Sam Subscriber" opens the details of "team.png"
    Then the response contains:
      """
      { "filename": "team.png", "usedBy": [{ "id": "{entry:Launch}", "title": "Launch" }], "publishedUses": 1 }
      """

  Scenario: An image field takes only the project's images
    Given "Ada Author" has uploaded the file "handbook.pdf"
    And "Olive Owner" has created an "Article" entry titled "Launch"
    When "Olive Owner" saves the entry "Launch" with:
      """
      { "title": "Launch", "photo": "{var:handbook.pdf}" }
      """
    Then the field error at "photo" says "Choose an image"
    When "Olive Owner" saves the entry "Launch" with:
      """
      { "title": "Launch", "photo": "0123456789abcdef01234567" }
      """
    Then the field error at "photo" says "That file no longer exists"

  Scenario: A file published content uses can't be deleted
    Given "Ada Author" has uploaded the file "team.png"
    And "Olive Owner" has created an "Article" entry with:
      """
      { "title": "Launch", "photo": "{var:team.png}" }
      """
    And the entry "Launch" has been published to "production"
    When "Ada Author" deletes the file "team.png"
    Then the request is refused with status 409 and code "asset_in_use"
    And the error message contains "Change or unpublish it first"
    When "Olive Owner" sends POST "/api/projects/{project}/entries/{entry:Launch}/unpublish" with:
      """
      { "environments": ["production"] }
      """
    And "Ada Author" deletes the file "team.png"
    Then the request succeeds with status 204
    When a website loads the public URL of "team.png"
    Then the request is refused with status 404

  Scenario Outline: Who can delete a file
    Given "Ada Author" has uploaded the file "team.png"
    When "<who>" deletes the file "team.png"
    Then the request <outcome>

    Examples:
      | who            | outcome                      |
      | Ada Author     | succeeds with status 204     |
      | Eddie Editor   | succeeds with status 204     |
      | Arthur Author  | is refused with status 403   |
      | Sam Subscriber | is refused with status 403   |

  Scenario Outline: AVIF, video, and audio uploads
    When "Ada Author" uploads "<file>"
    Then the request succeeds with status 201
    And the response contains:
      """
      { "kind": "<kind>", "contentType": "<type>" }
      """

    Examples:
      | file         | kind  | type       |
      | hero.avif    | image | image/avif |
      | promo.mp4    | video | video/mp4  |
      | demo.webm    | video | video/webm |
      | episode.mp3  | audio | audio/mpeg |
      | clip.ogg     | audio | audio/ogg  |
      | sound.wav    | audio | audio/wav  |

  Scenario: Asset tags, copyright, credit, and focal point metadata
    Given "Ada Author" has uploaded the file "hero.png", 400 by 200 pixels
    When "Ada Author" updates "hero.png" with:
      """
      { "tags": ["Hero", "Launch 2026"], "copyright": "© 2026 OpenCMS", "credit": "Photo by Ada", "focalPoint": { "x": 0.2, "y": 0.5 } }
      """
    Then the request succeeds
    And the response contains:
      """
      { "tags": ["hero", "launch 2026"], "copyright": "© 2026 OpenCMS", "credit": "Photo by Ada", "focalPoint": { "x": 0.2, "y": 0.5 } }
      """
    When "Sam Subscriber" filters the files by tag "hero"
    Then the files listed are:
      | filename |
      | hero.png |

  Scenario: Asset Trash: soft-delete, restore, delete forever, and auto-purge
    Given "Ada Author" has uploaded the file "team.png"
    And "Ada Author" has uploaded the file "promo.mp4"
    When "Ada Author" deletes the file "team.png"
    Then the request succeeds with status 204
    When "Ada Author" opens the Asset Trash
    Then the request succeeds
    And the response's "total" is "1"
    When "Ada Author" restores the file "team.png" from the Asset Trash
    Then the request succeeds
    When "Ada Author" opens the Asset Trash
    Then the response's "total" is "0"
    When "Ada Author" deletes the file "promo.mp4"
    And "Ada Author" deletes the file "promo.mp4" forever from the Asset Trash
    Then the request is refused with status 403
    When "Eddie Editor" deletes the file "promo.mp4" forever from the Asset Trash
    Then the request succeeds with status 204
    When "Ada Author" deletes the file "team.png"
    And 31 days go by
    And the job worker runs
    And "Eddie Editor" opens the Asset Trash
    Then the response's "total" is "0"
