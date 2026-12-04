Feature: Exporting an entry
  Any entry can be exported as a PDF, Word or Markdown document, made from the default template or one
  of the project's templates, in any of the project's languages. The file is made in the
  background from the saved entry; earlier exports stay listed in the entry's history, each
  with its download link.

  Background:
    Given a project "Field Guide" with members:
      | name             | role        |
      | Olive Owner      | owner       |
      | Eddie Editor     | editor      |
      | Cora Contributor | contributor |
      | Sam Subscriber   | subscriber  |
    And the project has a content type "Brief" with fields:
      | uid     | name    | type      | required | localized |
      | title   | Title   | text      | yes      | yes       |
      | summary | Summary | multiline |          |           |
    And "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "summary": "Line one\nLine two" }
      """

  Scenario: A PDF is made in the background
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    Then the request succeeds with status 202
    And the response contains:
      """
      { "status": "queued", "format": "pdf", "templateName": "Default", "entryTitle": "Kickoff", "createdBy": { "name": "Eddie Editor" } }
      """
    And the export is queued
    When the job worker runs
    Then the export is done
    And the export is named "Kickoff - Default.pdf"
    And the export was made from version 1 of the entry
    And the exported PDF reads:
      """
      Kickoff
      Brief
      Summary
      Line one
      Line two
      """

  Scenario: Downloading an export
    Given "Eddie Editor" has exported the entry "Kickoff" as PDF
    When "Eddie Editor" downloads the export
    Then the request succeeds
    And the response has the header "Content-Type" containing "application/pdf"
    And the response has the header "Content-Disposition" containing "attachment; filename=\"Kickoff - Default.pdf\""
    And the response has the header "X-Content-Type-Options" containing "nosniff"

  Scenario: A Word document from one of the project's templates
    Given the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}" },
        { "type": "text", "text": "{{summary}}" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as Word with the template "Report"
    And the job worker runs
    Then the export is named "Kickoff - Report.docx"
    And the exported Word document reads:
      """
      Kickoff
      Line one
      Line two
      """

  Scenario: Values are printed as text, never as markup
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Launch <b>now</b>" }
      """
    When "Eddie Editor" exports the entry "Launch <b>now</b>" as PDF
    And the job worker runs
    Then the exported PDF shows "Launch <b>now</b>" as text
    And the export is named "Launch _b_now_b_ - Default.pdf"

  Scenario: Exporting needs "Generate PDF / Word exports"; downloading only reading entries
    When "Sam Subscriber" exports the entry "Kickoff" as PDF
    Then the request is refused with status 403
    When "Cora Contributor" exports the entry "Kickoff" as PDF
    Then the request succeeds with status 202
    When the job worker runs
    And "Sam Subscriber" downloads the export
    Then the request succeeds

  Scenario: Exports stay inside their project
    Given "Eddie Editor" has exported the entry "Kickoff" as PDF
    And a project "Other" with members:
      | name         | role  |
      | Eddie Editor | owner |
    When "Eddie Editor" sends GET "/api/projects/{project:Other}/exports/{var:export}/download"
    Then the request is refused with status 404

  Scenario: One person can have only a few exports waiting at a time
    Given "Eddie Editor" has requested 5 exports of the entry "Kickoff"
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    Then the request is refused with status 429
    And the error message contains "Wait for your other exports to finish first."

  Scenario: A failed render is tried again
    Given the PDF renderer fails the next 1 time
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    And the job worker runs
    Then the export is queued
    When the job worker runs again after the retry delay
    Then the export is done

  Scenario: After three failed attempts the export fails with a readable message
    Given the PDF renderer fails the next 3 times
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    And the job worker runs
    And the job worker runs again after the retry delay
    And the job worker runs again after the retry delay
    Then the export failed with the message "The document couldn’t be generated. Try again, or ask an administrator to check the server log."
    And the export's message doesn't mention "Chromium"
    When "Eddie Editor" downloads the export
    Then the request is refused with status 404

  Scenario: An export of an entry deleted meanwhile fails at once
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    And "Eddie Editor" sends DELETE "/api/projects/{project}/entries/{entry:Kickoff}"
    And the job worker runs
    Then the export failed with the message "The entry was deleted."

  Scenario: An export whose template was deleted meanwhile fails at once
    Given the project has a document template "Report" for "Brief"
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Report"
    And "Olive Owner" deletes the template "Report"
    And the job worker runs
    Then the export failed with the message "The template was deleted."

  Scenario: Earlier exports are listed in the entry's history, newest first
    Given "Eddie Editor" has exported the entry "Kickoff" as PDF
    And "Eddie Editor" saves the entry "Kickoff" with:
      """
      { "title": "Kickoff", "summary": "Revised" }
      """
    And "Eddie Editor" has exported the entry "Kickoff" as Word
    When "Sam Subscriber" opens the export history of "Kickoff"
    Then the request succeeds
    And the response contains:
      """
      [
        { "format": "docx", "status": "done", "entryVersion": 2, "filename": "Kickoff - Default.docx", "createdBy": { "name": "Eddie Editor" } },
        { "format": "pdf", "status": "done", "entryVersion": 1, "filename": "Kickoff - Default.pdf" }
      ]
      """

  Scenario: Exporting in another language
    Given the project has the languages:
      | code  | name    |
      | en-us | English |
      | fr-fr | French  |
    And the entry "Kickoff" is translated into "fr-fr" with:
      """
      { "title": "Lancement" }
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF in "fr-fr"
    And the job worker runs
    Then the export is named "Kickoff (fr-fr) - Default.pdf"
    And the exported PDF shows "Lancement"
    And the exported PDF shows "Line one"
    And the exported PDF doesn't show "Kickoff"

  Scenario: Only the project's languages can be exported
    When "Eddie Editor" exports the entry "Kickoff" as PDF in "de-de"
    Then the request is refused with status 400 and code "unknown_locale"

  Scenario: A template of another content type can't be used
    Given the project has a content type "Memo" with fields:
      | uid   | name  | type | required |
      | title | Title | text | yes      |
    And the project has a document template "Memo sheet" for "Memo"
    When "Eddie Editor" exports the entry "Kickoff" as PDF with the template "Memo sheet"
    Then the request is refused with status 404
