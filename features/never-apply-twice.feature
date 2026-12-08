Feature: Never apply twice
  As a service that adds and subtracts quantities
  I want the mark of an applied request written in the transaction of its effect
  So that no repetition applies it again, wherever the process stops

  Scenario: The effect was applied and the response was lost
    Given a request applied its effect and failed before its response was kept
    When the same request arrives with the same key
    Then the effect is not applied again, and the response is built

  Scenario: A request that outlives its lease does not apply twice
    Given a request runs longer than the lease of its key
    And a repetition takes the key over and applies the effect
    When the first request tries to apply it
    Then its transaction fails and it is answered 409
