Feature: Images in documents
  Image fields, pictures in rich text and diagrams are printed in both PDF and Word documents.
  They're embedded in the file itself (PDFs are rendered with the network blocked), as PNG or
  JPEG, and big pictures are scaled down to at most 1600 pixels wide.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Page" with fields:
      | uid   | name  | type      | required | options           |
      | title | Title | text      | yes      |                   |
      | photo | Photo | asset     |          | {"kind": "image"} |
      | body  | Body  | rich_text |          |                   |
    And the project has an image asset "big.png" of 2400 by 1200 pixels
    And the project has an image asset "small.png" of 40 by 30 pixels

  Scenario: Images are embedded in the PDF, big ones scaled down
    Given "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Home", "photo": "{var:big.png}",
        "body": { "type": "doc", "content": [
          { "type": "paragraph", "content": [{ "type": "text", "text": "See:" }] },
          { "type": "image", "attrs": { "assetId": "{var:small.png}", "alt": "Inline" } }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Home" as PDF
    And the job worker runs
    Then the exported PDF has 2 pictures
    And the exported PDF's pictures are embedded in it
    And picture 1 in the exported PDF is a PNG of 1600 by 800 pixels
    And picture 2 in the exported PDF is a PNG of 40 by 30 pixels

  Scenario: Images are embedded in the Word document
    Given "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Home", "photo": "{var:big.png}",
        "body": { "type": "doc", "content": [{ "type": "image", "attrs": { "assetId": "{var:small.png}", "alt": "Inline" } }] }
      }
      """
    When "Eddie Editor" exports the entry "Home" as Word
    And the job worker runs
    Then the exported Word document has 2 pictures

  Scenario: A JPEG photo stays a JPEG
    Given the project has an image asset "photo.jpg" of 800 by 600 pixels
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Home", "photo": "{var:photo.jpg}" }
      """
    When "Eddie Editor" exports the entry "Home" as PDF
    And the job worker runs
    Then picture 1 in the exported PDF is a JPEG of 800 by 600 pixels

  Scenario: A template sets a picture's width and caption
    Given the project has a document template "Poster" for "Page" with layout:
      """
      [{ "type": "image", "path": "photo", "width": 50, "caption": "Front of {{title}}" }]
      """
    And "Eddie Editor" has created a "Page" entry with:
      """
      { "title": "Home", "photo": "{var:small.png}" }
      """
    When "Eddie Editor" exports the entry "Home" as PDF with the template "Poster"
    And the job worker runs
    Then picture 1 in the exported PDF takes 50% of the text width
    And the exported PDF shows "Front of Home"

  Scenario: An empty image field prints a dash in the default template
    Given "Eddie Editor" has created a "Page" entry titled "Home"
    When "Eddie Editor" exports the entry "Home" as PDF
    And the job worker runs
    Then the exported PDF has 0 pictures
    And the exported PDF reads:
      """
      Home
      Page
      Photo
      —
      Body
      —
      """

  Scenario: Diagrams are printed as pictures
    Given the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And "Eddie Editor" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>" } }
      """
    When "Eddie Editor" exports the entry "Onboarding" as PDF
    And the job worker runs
    Then the exported PDF has 1 picture
    And the exported PDF's pictures are embedded in it
    And picture 1 in the exported PDF is a PNG of 240 by 160 pixels
    When "Eddie Editor" exports the entry "Onboarding" as Word
    And the job worker runs
    Then the exported Word document has 1 picture

  Scenario: Diagrams in rich text are printed as pictures
    Given "Eddie Editor" has created a "Page" entry with:
      """
      {
        "title": "Home",
        "body": { "type": "doc", "content": [
          { "type": "paragraph", "content": [{ "type": "text", "text": "How it works:" }] },
          { "type": "diagram", "attrs": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>" } }
        ] }
      }
      """
    When "Eddie Editor" exports the entry "Home" as PDF
    And the job worker runs
    Then the exported PDF shows "How it works:"
    And the exported PDF has 1 picture
    And the exported PDF's pictures are embedded in it

  Scenario: A diagram placeholder in a Word template becomes its picture
    Given the project has a content type "Process" with fields:
      | uid   | name  | type    | required |
      | title | Title | text    | yes      |
      | flow  | Flow  | diagram |          |
    And a Word file "Process.docx" with the paragraphs:
      """
      {{title}}
      {{flow}}
      """
    And the project has the Word template "Process sheet" for "Process" from "Process.docx"
    And "Eddie Editor" has created a "Process" entry with:
      """
      { "title": "Onboarding", "flow": { "xml": "<mxGraphModel><root><mxCell id=\"0\"/></root></mxGraphModel>" } }
      """
    When "Eddie Editor" exports the entry "Onboarding" as Word with the template "Process sheet"
    And the job worker runs
    Then the exported Word document has 1 picture
    And the exported Word document shows "Onboarding"
