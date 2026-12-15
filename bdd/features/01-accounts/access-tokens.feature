Feature: Personal access tokens
  Scripts and assistants such as Claude use the API with a personal access token instead of
  the browser's session. A token acts as the person who made it, with exactly their
  permissions at the time of each request. It's shown once when it's made; afterwards only
  its first characters are listed, so people can tell their tokens apart.

  Background:
    Given a project "Website" with members:
      | name         | role       |
      | Olive Owner  | owner      |
      | Sam Reader   | subscriber |

  Scenario: Making a token
    When "Olive Owner" creates a personal access token named "Claude Desktop"
    Then the request succeeds with status 201
    And the new token is shown once, starting with "gpat_"
    And the token never expires

  Scenario: A token that expires
    When "Olive Owner" creates a personal access token named "Nightly import" that expires in 30 days
    Then the request succeeds with status 201
    And the token expires in 30 days

  Scenario Outline: Tokens that can't be made
    When "Olive Owner" creates a personal access token with:
      """
      <body>
      """
    Then the request is refused with status 400

    Examples:
      | body                                      |
      | { "name": "" }                            |
      | { "name": "Script", "expiresInDays": 0 }  |
      | { "name": "Script", "expiresInDays": 366 } |

  Scenario: The list shows names and the first characters, never the tokens
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    And "Olive Owner" has a personal access token named "Backup script"
    When the token "Claude Desktop" is used to send GET "/api/auth/me"
    And "Olive Owner" lists their personal access tokens
    Then the personal access tokens listed are:
      | name           | last used |
      | Backup script  | no        |
      | Claude Desktop | yes       |
    And the list shows only the first characters of each token

  Scenario: A token acts as its owner
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    When the token "Claude Desktop" is used to send GET "/api/auth/me"
    Then the response contains:
      """
      { "user": { "id": "{user:Olive Owner}", "name": "Olive Owner" } }
      """
    When the token "Claude Desktop" is used to send POST "/api/projects/{project}/content-types" with:
      """
      { "title": "Note", "schema": [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }] }
      """
    Then the request succeeds with status 201

  Scenario: A token never does more than its owner may, as of now
    Given "Sam Reader" has a personal access token named "Reader script"
    When the token "Reader script" is used to send GET "/api/projects/{project}/entries"
    Then the request succeeds
    When the token "Reader script" is used to send POST "/api/projects/{project}/content-types" with:
      """
      { "title": "Note", "schema": [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }] }
      """
    Then the request is refused with status 403
    Given "Sam Reader" is an admin of the project
    When the token "Reader script" is used to send POST "/api/projects/{project}/content-types" with:
      """
      { "title": "Note", "schema": [{ "uid": "title", "displayName": "Title", "type": "text", "required": true }] }
      """
    Then the request succeeds with status 201

  Scenario: A token of someone outside the project doesn't reveal it
    Given a user "Otto Outsider"
    And "Otto Outsider" has a personal access token named "Snooping"
    When the token "Snooping" is used to send GET "/api/projects/{project}"
    Then the request is refused with status 404

  Scenario: A token can't make more tokens
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    When the token "Claude Desktop" is used to create a personal access token named "Another"
    Then the request is refused with status 403
    And the error message contains "Create personal access tokens while signed in to the app"

  Scenario: A revoked token stops working at once
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    When "Olive Owner" revokes the personal access token "Claude Desktop"
    Then the request succeeds with status 204
    When the token "Claude Desktop" is used to send GET "/api/auth/me"
    Then the request is refused with status 401
    And the error message contains "Unknown, revoked or expired personal access token"

  Scenario: Nobody can revoke someone else's token
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    When "Sam Reader" revokes the personal access token "Claude Desktop"
    Then the request is refused with status 404
    When the token "Claude Desktop" is used to send GET "/api/auth/me"
    Then the request succeeds

  Scenario: An expired token stops working
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    And the personal access token "Claude Desktop" has expired
    When the token "Claude Desktop" is used to send GET "/api/auth/me"
    Then the request is refused with status 401

  Scenario: Deactivating the owner stops their tokens
    Given "Olive Owner" has a personal access token named "Claude Desktop"
    When an org admin deactivates "Olive Owner"
    And the token "Claude Desktop" is used to send GET "/api/auth/me"
    Then the request is refused with status 401

  Scenario Outline: Only personal access tokens are accepted
    When a script sends GET "/api/auth/me" with the bearer token "<token>"
    Then the request is refused with status 401
    And the error message contains "personal access token"

    Examples:
      | token                    |
      | gdt_a-delivery-token     |
      | gpat_made-up             |

  Scenario: Each person has at most 20 tokens
    Given "Olive Owner" already has 19 personal access tokens
    When "Olive Owner" creates a personal access token named "The last one"
    Then the request succeeds with status 201
    When "Olive Owner" creates a personal access token named "One too many"
    Then the request is refused with status 400
    And the error message contains "at most 20 tokens"

  Scenario: Clicking Create token twice makes one token
    The form ignores clicks while it's sending (client/src/utils/submitting.ts); no browser.

    When "Olive Owner" clicks Create token twice for a token named "Claude Desktop"
    Then the form shows no error
    And "Olive Owner" has 1 personal access token
