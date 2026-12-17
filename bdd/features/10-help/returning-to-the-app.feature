Feature: Returning to the app from help
  Help opens in a tab of its own from the (?) icon at the top of the app. The button at the top
  right of the help site leads back to the page help was opened from and names it ("Return to
  Entry"), so people can look something up and carry on where they left off. Someone who isn't
  signed in is led back to the sign-in page instead.

  Scenario Outline: The button names the page help was opened from and leads back to it
    Given someone is signed in
    When they open help from "<page>"
    Then the help site's button reads "<button>" and leads to "<page>"

    Examples:
      | page                                | button                   |
      | /                                   | Return to Dashboard      |
      | /teams/t1                           | Return to Team           |
      | /teams/t1/sections/quote            | Return to Section        |
      | /projects/p1                        | Return to Project        |
      | /projects/p1?tab=entries&view=trash | Return to Project        |
      | /projects/p1/content-types/article  | Return to Content type   |
      | /projects/p1/global-fields/seo      | Return to Global field   |
      | /projects/p1/reusable-blocks/quote  | Return to Reusable block |
      | /projects/p1/block-groups/hero      | Return to Block group    |
      | /projects/p1/entries/e1             | Return to Entry          |
      | /projects/p1/templates/t1           | Return to Template       |
      | /account/settings                   | Return to Settings       |
      | /account/tokens                     | Return to Access tokens  |
      | /admin/users                        | Return to Users          |
      | /admin/retention                    | Return to Data retention |

  Scenario: The help tab keeps its way back while reading on, and after a reload
    Given someone is signed in
    When they open help from "/projects/p1/entries/e1"
    And they go to another article and reload the page
    Then the help site's button reads "Return to Entry" and leads to "/projects/p1/entries/e1"

  Scenario: Help opened on its own leads to the dashboard
    Given someone is signed in
    When they open the help site directly
    Then the help site's button reads "Return to Dashboard" and leads to "/"

  Scenario Outline: Only the app's own pages are a way back
    An address from anywhere else leads to the dashboard, so a link to the help site can't send
    people off to another website.
    Given someone is signed in
    When they open help from "<address>"
    Then the help site's button reads "Return to Dashboard" and leads to "/"

    Examples:
      | address                   |
      | https://example.com/      |
      | //example.com/projects/p1 |
      | /\\example.com            |
      | /help/getting-started     |
      | /projects/p1/nowhere      |

  Scenario: Someone who isn't signed in is led back to the sign-in page
    Their session may also have ended while a page of the app stayed open.
    Given someone isn't signed in
    When they open the help site directly
    Then the help site's button reads "Return to login" and leads to "/login"
    When they open help from "/projects/p1/entries/e1"
    Then the help site's button reads "Return to login" and leads to "/login"
