"use strict";
const express = require("express");
const app = express();
const bodyParser = require("body-parser");
const cors = require("cors");
const fileUpload = require("express-fileupload");
const path = require("path");
const os = require("os");
const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const { convert } = require("html-to-text");
const catalyst = require("zcatalyst-sdk-node");

app.use(express.json());
app.use(bodyParser.json());
app.use(fileUpload());
app.use(express.urlencoded({ extended: true }));
app.use(cors());
app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

const env = process.env.CATALYST_USER_ENVIRONMENT;
console.log("Environment = ", env);

const orgId = env === "Production" ? "704480071" : "880801983";
const ref_token =
  env === "Production"
    ? "1000.438a02941eeb5144507dc08c5f564e92.298b6dd698fba6f91691e2b60808f074"
    : "1000.f07900979cefe050c196d1b1d2dd9db8.1984b9c7226e96bf41740b21b4f16950";

// Zoho OAuth Credentials
const credentials = {
  DESKConnector: {
    client_id: "1000.TP912Y334FVV9KWYOX6JWDZWDMXBXK",
    client_secret: "1d931fc8d41832e311f8a61b2ae5f0c106835af15a",
    auth_url: "https://accounts.zoho.com/oauth/v2/token",
    refresh_url: "https://accounts.zoho.com/oauth/v2/token",
    refresh_token: ref_token,
  },
};

// Function to get or generate a Zoho Access Token
async function getZohoAccessToken(req) {
  const catalystApp = catalyst.initialize(req);
  const cache = catalystApp.cache().segment();

  let accessToken = await cache.get("DeskConnector");
  if (!accessToken.cache_value) {
    //console.log("Access token not found in cache, generating a new one...");
    try {
      accessToken = await catalystApp
        .connection(credentials)
        .getConnector("DESKConnector")
        .getAccessToken();
      if (accessToken) {
        await cache.put("DeskConnector", accessToken, 1); // Store for 1 hour
        //console.log("New access token generated and cached.");
      }
    } catch (error) {
      console.error("Error generating Zoho access token:", error);
      return null;
    }
  } else {
    //console.log("Using cached access token.");
  }
  return accessToken.cache_value;
}

// Helper function to format date to IST
const formatToIST = (date) => {
  return new Date(date).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
  });
};

app.use(async (req, res, next) => {
  try {
    req.catalystApp = catalyst.initialize(req);
    let accessToken = await getZohoAccessToken(req);

    if (!accessToken) {
      accessToken = await getZohoAccessToken(req);
    }

    if (!accessToken) {
      return res.status(500).json({
        error: "Authentication failed: Unable to generate access token.",
      });
    }

    req.accessToken = accessToken;
    next();
  } catch (error) {
    res.status(500).json({ error: "Authentication middleware error." });
  }
});

async function uploadAttachmentToStratus(
  catalystApp,
  uniqueFileName,
  tempFilePath,
  stratusFilePath
) {
  const stratus = catalystApp.stratus();
  const bucket = stratus.bucket("esd");
  const uploadPath = stratusFilePath + `/${uniqueFileName}`;

  const res = await bucket.putObject(
    uploadPath,
    fs.createReadStream(tempFilePath)
  );

  // Get file details from storage
  const objectIns = bucket.object(uploadPath);
  const objectRes = await objectIns.getDetails();

  //console.log(`File ${uniqueFileName} uploaded to Catalyst Stratus.`);
  return JSON.stringify(objectRes);
}

// API Endpoint to create a user
app.post("/create-ticket", async (req, res) => {
  const data = JSON.parse(req.body.data);
  const files = req.files?.attachments;
  //console.log(req.files);
  //console.log("Data:", data);
  //console.log("Files:", files);

  if (
    !data.DESKID ||
    !data.category ||
    !data.property_name ||
    !data.email ||
    !data.subject ||
    !data.description ||
    !data.priority
  ) {
    return res.status(400).json({ error: "Missing required fields" });
  }
  //console.log("access token:", req.accessToken);

  try {
    const accessToken = req.accessToken;

    // Create Ticket
    const ticketResponse = await axios.post(
      "https://desk.zoho.com/api/v1/tickets",
      {
        contactId: env === "Production" ? data.DESKID : "1095951000012580004",
        status: "Open",
        customFields: {
          "Category.": data.category,
          "Building Name.": data.property_name,
        },
        email: env === "Production" ? data.email : "aj637061@gmail.com",
        departmentId:
          env === "Production" ? "467658000000006907" : "1095951000000006907",
        subject: data.subject,
        description: data.description,
        priority: data.priority,
      },
      {
        headers: {
          Authorization: `Zoho-oauthtoken ${accessToken}`,
          "Content-Type": "application/json",
          orgId: orgId,
        },
      }
    );

    const ticketId = ticketResponse?.data.id;
    if (!ticketId) {
      return res
        .status(500)
        .json({ message: "Failed to create ticket at desk" });
    }

    const catalystApp = req.catalystApp;
    let attachmentIDs = [];

    if (files) {
      const fileArray = Array.isArray(files) ? files : [files];

      for (const file of fileArray) {
        const timestamp = Date.now();
        const uniqueFileName = `${timestamp}_filename${file.name}`;
        const tempFilePath = path.join(os.tmpdir(), uniqueFileName);
        await file.mv(tempFilePath);
        const fileStream = fs.createReadStream(tempFilePath);

        try {
          // Upload attachment to Zoho Desk
          const formData = new FormData();
          formData.append("file", fileStream, uniqueFileName);

          await axios.post(
            `https://desk.zoho.com/api/v1/tickets/${ticketId}/attachments`,
            formData,
            {
              headers: {
                ...formData.getHeaders(),
                Authorization: `Zoho-oauthtoken ${req.accessToken}`,
              },
            }
          );

          const attachmentID = await uploadAttachmentToStratus(
            catalystApp,
            uniqueFileName,
            tempFilePath,
            "Ticket"
          );
          attachmentIDs.push(attachmentID);
        } catch (uploadError) {
          console.error(
            "Attachment upload error:",
            uploadError.response?.data || uploadError.message
          );
        } finally {
          fs.unlinkSync(tempFilePath);
        }
      }
    }

    //console.log("Attachment IDs:", attachmentIDs);
    const attachmentIDString = attachmentIDs.join(",");

    const response = await catalystApp.datastore().table("Tickets").insertRow({
      PropertyID: ticketResponse.data.departmentId,
      PropertyName: data.property_name,
      Category: data.category,
      Subject: ticketResponse.data.subject,
      Description: ticketResponse.data.description,
      Ticket_Priority: ticketResponse.data.priority,
      Attachement: attachmentIDString,
      Email: data.email,
      TicketID: ticketId,
      Status: "Open",
      Ticket_No: ticketResponse.data.ticketNumber,
    });

    res.json({
      message: "Ticket created successfully",
      Deskdata: ticketResponse.data,
      catalystData: response,
    });
  } catch (error) {
    console.error(
      "Error creating ticket:",
      error.response?.data || error.message
    );
    res
      .status(500)
      .json({ message: "Failed to create ticket", error: error.message });
  }
});

app.post("/addTicket", async (req, res) => {
  const data = req.body;
  //console.log("Data:", req.body);

  const ticketID = data.TicketID;

  if (!data && !ticketID) {
    return res.status(400).json({ error: "Missing dticket data" });
  }

  try {
    const catalystApp = req.catalystApp;

    const query = `SELECT * FROM Tickets WHERE TicketID = '${ticketID}'`;
    const result = await catalystApp.zcql().executeZCQLQuery(query);

    if (result && result.length > 0) {
      res
        .status(200)
        .json({ success: "true", message: "Ticket already exists" });
    }

    const datastore = catalystApp.datastore();
    const ticket = await datastore.table("Tickets");
    const response = await ticket.insertRow(data);

    res.status(200).json({ success: "true", data: response });
  } catch (err) {
    res.status(500).json({ sucess: "false", error: err.message });
  }
});

app.get("/ticket", async (req, res) => {
  // const { ticketId } = req.params;
  // //console.log("Here is the Undefined thing",ticketId);

  try {
    const response = await axios.get(`https://desk.zoho.com/api/v1/tickets`, {
      headers: {
        Authorization: `Zoho-oauthtoken ${req.accessToken}`,
        orgId: orgId,
      },
    });

    const responseLength = response.data.data.length;
    //console.log("length", responseLength);

    res.status(200).json({
      message: "Tickets Fetched Successfully",
      count: responseLength,
      data: response.data,
    });
  } catch (error) {
    res.status(500).json({
      message: "Error Fetching Threads",
      error: error.response?.data || error.message,
    });
  }
});

app.get("/ticket/:ticketId/threads", async (req, res) => {
  const { ticketId } = req.params;
  //console.log(ticketId);

  try {
    const ticketresponse = await axios.get(
      `https://desk.zoho.com/api/v1/tickets/${ticketId}/threads`,
      {
        headers: {
          Authorization: `Zoho-oauthtoken ${req.accessToken}`,
          orgId: orgId,
        },
      }
    );

    const commentsResponse = await axios.get(
      `https://desk.zoho.com/api/v1/tickets/${ticketId}/comments`,
      {
        headers: {
          Authorization: `Zoho-oauthtoken ${req.accessToken}`,
          orgId: orgId,
        },
      }
    );

    //console.log("Threads:", ticketresponse.data.data);
    //console.log("Comments:", commentsResponse.data.data);

    // Format threads
    const threads = ticketresponse.data.data.map((thread) => ({
      id: thread.id,
      content: thread.summary.split("---- on")[0].trim(),
      createdTimeUTC: new Date(thread.createdTime).getTime(), // Store UTC timestamp for sorting
      createdTime: formatToIST(thread.createdTime), // Display in IST
      createdBy: thread.author.name,
      commenter: thread.author.type,
      type: "thread",
    }));

    const comments = commentsResponse.data.data
      .filter((comment) => comment.isPublic === true) // Ensure only public comments are returned
      .map((comment) => {
        const plainTextContent = convert(comment.content, { wordwrap: false });

        return {
          id: comment.id,
          content: plainTextContent,
          createdTimeUTC: new Date(comment.commentedTime).getTime(), // Store UTC timestamp for sorting
          createdTime: formatToIST(comment.commentedTime), // Display in IST
          createdBy: comment.commenter?.name || "Unknown",
          commenter: comment.commenter?.type || "Unknown", // Handle missing commenter type
          type: "comment",
        };
      });

    // Merge & sort by UTC time (ascending order)
    const messages = [...threads, ...comments].sort(
      (a, b) => a.createdTimeUTC - b.createdTimeUTC
    );

    // Remove UTC timestamp from final response
    const formattedMessages = messages.map(
      ({ createdTimeUTC, ...rest }) => rest
    );

    res.status(200).json({
      message: "Threads Fetched Successfully",
      data: formattedMessages,
    });
  } catch (error) {
    res.status(500).json({
      message: "Error Fetching Threads",
      error: error.response?.data || error.message,
    });
  }
});

app.get("/ticket/:ticketId/comments", async (req, res) => {
  const { ticketId } = req.params;
  //console.log(ticketId);

  try {
    const response = await axios.get(
      `https://desk.zoho.com/api/v1/tickets/${ticketId}/comments`,
      {
        headers: {
          Authorization: `Zoho-oauthtoken ${req.accessToken}`,
          orgId: orgId,
        },
      }
    );

    res
      .status(200)
      .json({ message: "Threads Fetched Successfully", data: response.data });
  } catch (error) {
    res.status(500).json({
      message: "Error Fetching Threads",
      error: error.response?.data || error.message,
    });
  }
});

app.post("/updateTicket", async (req, res) => {
  const ROWID = req.params.ROWID;
  const status = req.body.Status;
  //console.log(ROWID, status);

  try {
    const catalystApp = req.catalystApp;
    const response = await catalystApp.datastore().table("Tickets").updateRow({
      ROWID,
      Status: status,
    });

    // Corrected response handling
    return res.status(200).json({
      success: true,
      data: response,
      message: "Ticket updated successfully",
    });
  } catch (err) {
    // Corrected error handling
    return res.status(500).json({
      success: false,
      message: "Failed to update ticket",
    });
  }
});

app.post("/updateTicket/:ticketID", async (req, res) => {
  const ticketID = req.params.ticketID;
  const updateData = req.body;
  const catalystApp = req.catalystApp;

  //console.log ** ("Ticket ID:", ticketID);
  //console.log("Update Data:", updateData);

  try {
    const query = `SELECT ROWID FROM Tickets WHERE TicketID='${ticketID}'`;
    const response = await catalystApp.zcql().executeZCQLQuery(query);

    //console.log(response);

    if (response && response.length > 0) {
      const ROWID = response[0].Tickets.ROWID;

      const updateResponse = await catalystApp
        .datastore()
        .table("Tickets")
        .updateRow({
          ROWID,
          ...updateData,
        });

      res.status(200).json({
        success: true,
        message: "Status updated successfully",
        data: updateResponse,
      });
    } else {
      res.status(404).json({
        success: false,
        message: "No ticket exists with the given ticketID",
      });
    }
  } catch (err) {
    res.status(500).json({
      success: false,
      message: "Error updating ticket status",
      error: err.message,
    });
  }
});


app.post("/add-comment", async (req, res) => {
  const { ticketId, content } = req.body;

  if (!ticketId || !content) {
    return res.status(400).json({ error: "ticketId and content are required" });
  }

  const zohoDeskUrl = `https://desk.zoho.com/api/v1/tickets/${ticketId}/comments`;

  try {
    const response = await axios.post(
      zohoDeskUrl,
      {
        isPublic: "true",
        attachmentIds: [],
        contentType: "html",
        content: content,
        commenterId: "1095951000012720001",
        commenter: {
          id: "1095951000012720001",
          name: "Aj637061",
          email: "aj637061@gmail.com",
          type: "END_USER",
          firstName: "",
          lastName: "Aj637061",
          roleName: "PortalUser",
        },
      },
      {
        headers: {
          orgId: orgId,
          Authorization: `Zoho-oauthtoken ${req.accessToken}`,
          "Content-Type": "application/json",
        },
      }
    );

    res.json(response.data);
  } catch (error) {
    res
      .status(error.response?.status || 500)
      .json({ error: error.message, details: error.response?.data });
  }
});

app.post("/add-thread", async (req, res) => {
  const { ticketId, content, contactID, email } = req.body;
  //console.log(req.body);

  //console.log(req.accessToken);

  // const files = req.files.file;
  // //console.log(files);

  if (!ticketId || !content) {
    return res.status(400).json({ error: "Missing required parameters" });
  }

  const zohoDeskUrl = `https://desk.zoho.com/api/v1/tickets/${ticketId}/sendReply`;

  try {
    const response = await axios.post(
      zohoDeskUrl,
      {
        ticketStatus: "Open",
        channel: "EMAIL",
        attachmentIds: [],
        to:
          env === "Production"
            ? "helpdesk@skyi.com"
            : "support@skyihelpcenter1740736738651.zohodesk.com", // sandbox
        fromEmailAddress: env === "Production" ? email : "aj637061@gmail.com",
        contentType: "plainText",
        content: content,
        isForward: true,
      },
      {
        headers: {
          orgId: orgId,
          Authorization: `Zoho-oauthtoken ${req.accessToken}`,
          "Content-Type": "application/json",
          impersonatedUserId:
            env === "Production" ? contactID : "1095951000012580004",
        },
      }
    );

    const threads = {
      id: response.data.id,
      content: response.data.summary,
      createdTimeUTC: new Date(response.data.createdTime).getTime(),
      createdTime: formatToIST(response.data.createdTime),
      createdBy: response.data.impersonatedUser.name,
      commenter: response.data.impersonatedUser.type,
      type: "thread",
    };

    res.status(200).json({
      success: true,
      message: "Added Thread successfully",
      data: threads,
    });
  } catch (error) {
    res
      .status(error.response?.status || 500)
      .json({ error: error.message, details: error.response?.data });
  }
});

app.post("/sendingEmail", async (req, res) => {
  const catalystApp = req.catalystApp;
  let email = catalystApp.email();

  try {
    // Ticket Details
    const ticketId = "1218";
    const zohoDeskEmail = "support@skyihelpcenter1740736738651.zohodesk.com";

    const originalMessageId =
      "<ticket.1174@skyihelpcenter1740736738651.zohodesk.com>";

    let config = {
      from_email: "tanuj@fristinetech.com",
      to_email: [zohoDeskEmail],
      subject: `[## ${ticketId} ##] Re: dsv`,
      content: [
        {
          type: "text/html",
          value: `Hello,<br><br>This is a follow-up response to your ticket #${ticketId}.<br><br>Best regards,<br>Your Support Team`,
        },
      ],
    };

    let mailPromise = await email.sendMail(config);
    //console.log(mailPromise);
    res.send(mailPromise);
  } catch (err) {
    res.send({ message: err.message });
  }
});

app.use((req, res) => {
  res.status(404).send("The page you are looking for does not exist.");
});

module.exports = app;
