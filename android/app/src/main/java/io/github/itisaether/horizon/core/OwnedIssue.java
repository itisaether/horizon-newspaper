package io.github.itisaether.horizon.core;

import org.json.JSONObject;
import org.json.JSONException;
import java.io.IOException;

public final class OwnedIssue {
    public final Issue issue;
    public final String name, location, scanPath, hash;
    public OwnedIssue(Issue issue, String name, String location, String scanPath, String hash) {
        this.issue = issue; this.name = name; this.location = location; this.scanPath = scanPath; this.hash = hash;
    }
    public JSONObject json() throws JSONException {
        return new JSONObject().put("issue", issue.json()).put("name", name).put("location", location).put("scanPath", scanPath).put("hash", hash);
    }
    public static OwnedIssue from(JSONObject o) throws IOException, JSONException {
        return new OwnedIssue(Issue.from(o.getJSONObject("issue")), o.getString("name"), o.getString("location"), o.optString("scanPath", ""), o.getString("hash"));
    }
}
