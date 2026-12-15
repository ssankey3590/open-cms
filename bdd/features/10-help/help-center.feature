Feature: The help center
  The help center (/help, the (?) icon in the menu) explains the app in articles written in
  Markdown and kept in docs/help. Folders are categories, nested as deep as needed, and number
  prefixes put them in reading order without showing up in page addresses. Articles link to each
  other by file, and those links lead to the right help pages; nothing in an article can inject
  markup into the page.

  Background:
    Given the help center has these articles:
      | file                                               | text                                                                                                                                   |
      | index.md                                           | # Welcome\n\nStart with [signing in](01-getting-started/01-signing-in.md).                                                              |
      | 01-getting-started/01-signing-in.md                | # Signing in\n\nUse your email address.                                                                                                |
      | 01-getting-started/02-finding-your-way.md          | # Finding your way\n\nSee [fields](../02-content-model/02-fields/) and [text limits](../02-content-model/02-fields/01-text.md#limits). |
      | 02-content-model/index.md                          | # The content model\n\nAbout content types.                                                                                            |
      | 02-content-model/01-content-types.md               | # Content types\n\nBuilt in the [builder](https://example.com/builder).                                                                |
      | 02-content-model/02-fields/01-text.md              | # Text fields\n\n## Limits\n\nUp to 200 characters.                                                                                    |
      | 02-content-model/02-fields/09-advanced/blocks.md   | # Modular blocks\n\nSections of a page. <script>alert(1)</script>                                                                      |
      | 02-content-model/02-fields/10-advanced-too/old.md  | # Old fields\n\nSee [the gone page](missing.md).                                                                                       |
      | no-number.md                                       | Nothing but text.                                                                                                                      |

  Scenario: Folders are categories, nested to any depth and ordered by their number
    Then the help center reads:
      """
      Getting started
        - Signing in
        - Finding your way
      The content model
        - Content types
        Fields
          - Text fields
          Advanced
            - Modular blocks
          Advanced too
            - Old fields
      - No number
      """

  Scenario: Titles come from the first heading, and a folder's index.md names it
    Then the help home page is titled "Welcome"
    And the help page "/help/content-model" is the category "The content model"
    And the help page "/help/content-model/fields" is the category "Fields"
    And the help page "/help/no-number" is the article "No number"

  Scenario: Number prefixes are left out of page addresses
    Then the help page "/help/getting-started/signing-in" is the article "Signing in"
    And the help page "/help/content-model/fields/advanced/blocks" is the article "Modular blocks"
    And the help page "/help/content-model/fields/advanced/blocks" is found under "Help › The content model › Fields › Advanced"
    And there is no help page "/help/02-content-model/01-content-types"
    And there is no help page "/help/content-model/nope"

  Scenario: Links to other articles and folders become help pages
    When someone opens the help page "/help/getting-started/finding-your-way"
    Then the help page links to "/help/content-model/fields"
    And the help page links to "/help/content-model/fields/text#limits"
    And the help page has no broken links

  Scenario: The home page links to articles by their file too
    When someone opens the help page "/help"
    Then the help page links to "/help/getting-started/signing-in"

  Scenario: Sections of an article can be linked to
    When someone opens the help page "/help/content-model/fields/text"
    Then the help page's heading "Limits" can be linked to as "#limits"

  Scenario: Links to other websites open in a new tab
    When someone opens the help page "/help/content-model/content-types"
    Then the help page opens "https://example.com/builder" in a new tab

  Scenario: An article can't inject markup into the page
    When someone opens the help page "/help/content-model/fields/advanced/blocks"
    Then the help page shows "<script>alert(1)</script>" as text
    And the help page has no "script" element

  Scenario: A link to an article that doesn't exist is reported as broken
    When someone opens the help page "/help/content-model/fields/advanced-too/old"
    Then the help page reports "missing.md" as a broken link

  Scenario: Searching finds words in titles and text, title matches first
    When someone searches the help for "content"
    Then the help search finds, in order:
      | The content model |
      | Content types     |
    When someone searches the help for "sections"
    Then the help search finds, in order:
      | Modular blocks |
    When someone searches the help for "   "
    Then the help search finds nothing

  Scenario: Every article in the help center has a title and working links
    Given the help center has the articles in docs/help
    Then the help home page has a title
    And every help article starts with a "# " heading
    And no help article links to a page or picture that doesn't exist
    And no help category is empty
    And the help category "/help/claude" has the articles:
      | Personal access tokens |
      | Setting Claude up      |
      | What Claude can do     |

  Scenario: The field settings article says a saved field keeps its UID
    The builder locks a saved field's UID, since entries, templates and API clients use it.
    Given the help center has the articles in docs/help
    When someone opens the help page "/help/content-model/fields/field-settings"
    Then the help page shows "Once the field is saved, its UID can't be changed" as text
    And the help page shows "To use another UID, delete the field and add it again" as text
    And the help page has no broken links
