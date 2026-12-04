Feature: Markdown text
  A single-line or multi-line text field can hold Markdown: whoever designs the content type
  turns on "Markdown" for the field. People type the Markdown in the form and can preview it
  formatted. Documents print it formatted wherever the template prints formatted text (the
  default template, and the "Formatted text" block of a template of your own), and as plain
  text, without the Markdown, in placeholders such as {{summary}}. Websites get the Markdown as
  it was typed. HTML in Markdown is always shown as text.

  The form's preview is specified against the code it runs: markdownBlocks in
  packages/shared/src/markdownText.ts.

  Background:
    Given a project "Field Guide" with members:
      | name         | role   |
      | Olive Owner  | owner  |
      | Eddie Editor | editor |
    And the project has a content type "Brief" with fields:
      | uid     | name    | type      | required | options              |
      | title   | Title   | text      | yes      |                      |
      | tagline | Tagline | text      |          | {"markdown": true}   |
      | summary | Summary | multiline |          | {"markdown": true}   |
      | notes   | Notes   | multiline |          |                      |

  Scenario: A text field holds Markdown as it was typed
    When "Eddie Editor" starts a "Brief" entry with:
      """
      { "title": "Kickoff", "tagline": "The *first* one", "summary": "We **must** ship.\n\n- Tea\n- Cake" }
      """
    Then the request succeeds
    And the response contains:
      """
      { "fields": { "tagline": "The *first* one", "summary": "We **must** ship.\n\n- Tea\n- Cake" } }
      """

  Scenario Outline: Markdown is for text without a format, holding one value, that isn't the title
    When "Olive Owner" creates a content type titled "Page" with schema:
      """
      [
        { "uid": "title", "displayName": "Title", "type": "text", "required": true <title> },
        { "uid": "field", "displayName": "Field", "type": "<type>", "options": { "markdown": true <options> } <extra> }
      ]
      """
    Then the schema is refused with the issues:
      | path   | message   |
      | <path> | <message> |

    Examples:
      | title                               | type      | options               | extra              | path               | message                                                                  |
      |                                     | text      | , "format": "email"   |                    | 1.options.markdown | Markdown text can’t also have a format                                   |
      |                                     | multiline |                       | , "multiple": true | 1.multiple         | Markdown text holds one value; put it in a group with multiple items for several |
      | , "options": { "markdown": true }   | text      |                       |                    | 0.options.markdown | The title field can’t be Markdown                                        |

  Scenario: Previewing Markdown in the form shows it formatted
    When someone previews the Markdown:
      """
      # Plan

      We **must** ship *by* `May`, see [the plan](https://example.com/plan).

      - Tea
      - Cake

      1. First

      > Said once
      """
    Then the preview shows:
      | block     | text                                 |
      | heading 2 | Plan                                 |
      | paragraph | We must ship by May, see the plan.   |
      | bullet    | Tea                                  |
      | bullet    | Cake                                 |
      | numbered  | First                                |
      | quote     | Said once                            |
    And the preview shows "must" in bold
    And the preview shows "by" in italics
    And the preview shows "May" as code
    And the preview links "the plan" to "https://example.com/plan"

  Scenario: Single-line Markdown is one line of formatting
    When someone previews the single-line Markdown "# Not a **heading**"
    Then the preview shows:
      | block     | text              |
      | paragraph | # Not a heading   |
    And the preview shows "heading" in bold

  Scenario: HTML and unsafe links in Markdown are only text
    When someone previews the Markdown "<img src=x onerror=alert(1)> [click](javascript:alert(1))"
    Then the preview shows:
      | block     | text                                     |
      | paragraph | <img src=x onerror=alert(1)> [click](javascript:alert(1)) |
    And the preview has no links

  Scenario: The default template prints Markdown formatted
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "tagline": "The *first* one", "summary": "We **must** ship.\n\n- Tea\n- Cake", "notes": "Keep **this**" }
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    And the job worker runs
    Then the exported PDF reads:
      """
      Kickoff
      Brief
      Tagline
      The first one
      Summary
      We must ship.
      Tea
      Cake
      Notes
      Keep **this**
      """
    And the exported PDF shows "must" in bold
    And the exported PDF shows "first" in italics

  Scenario: A template prints Markdown formatted with a Formatted text block, and as plain text in a placeholder
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "tagline": "The *first* one", "summary": "We **must** ship." }
      """
    And the project has a document template "Report" for "Brief" with layout:
      """
      [
        { "type": "heading", "level": 1, "text": "{{title}}: {{tagline}}" },
        { "type": "richText", "path": "summary" }
      ]
      """
    When "Eddie Editor" exports the entry "Kickoff" as Word with the template "Report"
    And the job worker runs
    Then the exported Word document reads:
      """
      Kickoff: The first one
      We must ship.
      """
    And the exported Word document shows "must" in bold

  Scenario: Markdown exports keep the Markdown
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "summary": "We **must** ship.\n\n- Tea\n- Cake" }
      """
    When "Eddie Editor" exports the entry "Kickoff" as Markdown
    And the job worker runs
    Then the exported Markdown shows:
      """
      ## Summary

      We **must** ship.

      - Tea
      - Cake
      """

  Scenario: HTML in Markdown is printed as text
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "summary": "Hi <b>there</b>" }
      """
    When "Eddie Editor" exports the entry "Kickoff" as PDF
    And the job worker runs
    Then the exported PDF shows "<b>there</b>" as text

  Scenario: Websites get the Markdown as it was typed
    Given "Eddie Editor" has created a "Brief" entry with:
      """
      { "title": "Kickoff", "summary": "We **must** ship." }
      """
    And the entry "Kickoff" has been published to "production"
    And a delivery token for the "production" environment
    When the website requests "/content-types/brief/entries/{entry:Kickoff}"
    Then the response contains:
      """
      { "entry": { "fields": { "summary": "We **must** ship." } } }
      """
