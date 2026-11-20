def canonical($project): $project + ".vercel.app";

def expected_route:
  if .name == canonical($project) then .redirect == null
  elif $project == "provena-web-production" and .name == "useprovena.ai" then .redirect == null
  elif $project == "provena-web-production" and .name == "www.useprovena.ai" then
    .redirect == "useprovena.ai" and .redirectStatusCode == 308
  else false
  end;

($project == "provena-web-production" or $project == "provena-workflows-production") and
.pagination.next == null and
(.domains | type == "array") and
([.domains[].name] | length == (unique | length) and index(canonical($project)) != null and
  ($project != "provena-web-production" or index("useprovena.ai") != null)) and
all(.domains[]; .verified == true and .gitBranch == null and .customEnvironmentId == null and expected_route)
