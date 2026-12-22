Feature: Template editor variables reference
  The template editor always displays all available variables for the content type — lists for
  repeating blocks ("For each item of"), fields for placeholders and conditions, and loop
  variables in scope (including modular block types and table row aliases).

  Specified against client/src/utils/templatePaths.ts.

  Scenario: Lists and modular blocks appear immediately for "For each item of"
    Given a content type schema with fields, a repeating group "contacts", and modular blocks "parts"
    When listing template variables at the root of the template
    Then the list variables include "contacts" and "parts"
    And the field variables include "title" and "owner.email"

  Scenario: Selecting a block inside a modular-blocks repeat reveals loop variables
    Given a content type schema with fields, a repeating group "contacts", and modular blocks "parts"
    When inspecting variables inside a repeat over "parts" called "part"
    Then the in-scope variables include "part.$index", "part.$block", "part.text", and "part.items"
    And "part.$block" lists block types "quote" and "bullets"

  Scenario: Filtering variables finds matching paths by display name or path
    Given a content type schema with fields, a repeating group "contacts", and modular blocks "parts"
    When filtering template variables by "Email"
    Then only "owner.email" remains in the field variables
