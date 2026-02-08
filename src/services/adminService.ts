import { NextFunction } from "express";
import { v4 as uuidv4 } from "uuid";
import { PrismaClient } from "@prisma/client";
import {
  AddVenueRequestBody,
  AdminDashboardDataServiceResponse,
  ApproveEventRequestBody,
  EventResponse,
  FilteredVenueResponse,
  FilterOptions,
  VenueHistoryFilter,
  VenueHistoryResponse,
  VenueResponse,
} from "../types/Event-types/EventTypes";
import { ErrorResponse } from "../utils/errorResponse";
import { sendPushNotification } from "../utils/firebase";

const prisma: any = new PrismaClient();

export const getVenueHistoryService = async (
  pageNumber: number,
  pageSize: number,
  filters: VenueHistoryFilter,
  next: NextFunction
): Promise<VenueHistoryResponse[]> => {
  try {
    const skip = (pageNumber - 1) * pageSize;

    // Set default date range to last 30 days if not provided
    const startDate = filters.startDate || new Date();
    startDate.setDate(startDate.getDate() - 30);

    const endDate = filters.endDate || new Date();

    // Build where clause for filtering
    const whereClause: any = {
      createdAt: {
        gte: startDate,
        lte: endDate,
      },
    };

    // Add venue name filter if provided
    if (filters.venueName) {
      whereClause.venueName = {
        contains: filters.venueName,
        mode: "insensitive" as const,
      };
    }

    // Add location type filter if provided
    if (filters.locationType) {
      whereClause.locationType = filters.locationType;
    }

    // Get venue history
    const venueHistory = await prisma.venue.findMany({
      skip,
      take: pageSize,
      where: whereClause,
      select: {
        id: true,
        venueName: true,
        locationType: true,
        maxAttendees: true,
        createdAt: true,
        admin: {
          select: {
            name: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    // Transform to match your existing venue response format
    const transformedHistory: VenueHistoryResponse[] = venueHistory.map(
      (venue: any) => ({
        id: venue.id,
        venueName: venue.venueName,
        locationType: venue.locationType,
        maxAttendees: venue.maxAttendees,
        // Include additional history fields if needed
        createdAt: venue.createdAt,
        adminName: venue.admin?.name || "System Admin",
      })
    );

    return transformedHistory;
  } catch (error: any) {
    console.error("Venue history service error:", error);
    next(error);
    throw error;
  }
};

export const addVenuService = async (
  input: AddVenueRequestBody,
  userId: string,
  next: NextFunction
): Promise<boolean> => {
  try {
    const docId: any = uuidv4();
    const venue = await prisma.venue.create({
      data: {
        id: docId,
        adminId: userId,
        venueName: input.venueName,
        locationType: input.locationType,
        maxAttendees: input.maxAttendees,
        // freeSlots: input.maxAttendees,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    if (venue) {
      return true;
    } else {
      return false;
    }
  } catch (error: any) {
    next(error);
    throw error;
  }
};

export const getAllVenuService = async (
  pageNumber: number,
  pageSize: number,
  next: NextFunction,
  venueId?: string
): Promise<VenueResponse[]> => {
  try {
    const skip = (pageNumber - 1) * pageSize;
    const getAllEvent = await prisma.venue.findMany({
      skip,
      take: pageSize,
      where: venueId
        ? {
            id: venueId,
          }
        : undefined,
      select: {
        id: true,
        venueName: true,
        locationType: true,
        maxAttendees: true,
      },
    });

    return getAllEvent;
  } catch (error: any) {
    next(error);
    throw error;
  }
};

export const updateVenuService = async (
  data: AddVenueRequestBody,
  venueId: string,
  next: NextFunction
): Promise<string> => {
  try {
    const updateEvent = await prisma.venue.update({
      where: {
        id: venueId,
      },
      data: {
        venueName: data?.venueName,
        locationType: data?.locationType,
        maxAttendees: data?.maxAttendees,
      },
    });

    if (updateEvent) {
      return "Event update complete";
    } else {
      return "Event update failed";
    }
  } catch (error: any) {
    next(error);
    throw error;
  }
};

export const approveEventService = async (
  next: NextFunction,
  data: ApproveEventRequestBody
): Promise<string> => {
  try {
    const eventApproved = await prisma.event.update({
      where: {
        id: data?.eventId,
      },
      data: {
        approvedLetterLink: data?.isApproved ? data?.approvedLetterLink : null,
        approverName: data?.approverName,
        approverRole: data?.approverRole,
        isApproved: data?.isApproved,
        reason: data?.isApproved === false ? data?.reason : null,
      },
    });

    if (data?.isApproved === false) {
      await prisma.venueDates.updateMany({
        where: {
          eventId: data?.eventId,
        },
        data: {
          isSelected: false,
        },
      });
    }

    const organizer = await prisma.user.findFirst({
      where: {
        id: eventApproved?.sendrId,
      },
    });

    // send a push notification to the organizer (if they have an FCM token)
    if (organizer && organizer?.notificationToken) {
      try {
        const title = data?.isApproved ? "Event Approved" : "Event Rejected";
        const body = data?.isApproved
          ? `Your event "${eventApproved.eventName}" has been approved.`
          : `Your event "${eventApproved.eventName}" was not approved.${
              data?.reason ? ` Reason: ${data.reason}` : ""
            }`;

        await sendPushNotification(organizer.fcmToken, title, body);
        console.log("Notification sent to organizer:", organizer.id);
      } catch (notifyError: any) {
        console.error("Failed to send notification:", notifyError);
        // don't fail the whole flow if notification fails
      }
    }

    if (eventApproved) {
      return "Event Active Change Complete";
    } else {
      return "Event Approve Failed";
    }
  } catch (error: any) {
    next(error);
    throw error;
  }
};

export const pendingApproveEventService = async (
  next: NextFunction,
  limit?: number
): Promise<EventResponse[]> => {
  try {
    const pendingApproveEvents = await prisma.event.findMany({
      where: {
        isPublished: false,
      },
      orderBy: {
        eventDate: "asc",
      },
      take: limit,
      select: {
        id: true,
        eventDate: true,
        eventTime: true,
        eventLocation: true,
        eventName: true,
        senderName: true,
        reason: true,
        senderRole: true,
        senderOrganization: true,
        letterLink: true,
        isApproved: true,
      },
    });

    return pendingApproveEvents;
  } catch (error: any) {
    next(error);
    throw error;
  }
};

// service
export const filterEventService = async (
  filters: FilterOptions,
  next: NextFunction
): Promise<FilteredVenueResponse[]> => {
  try {
    let finalStartTime = filters.startTime;
    let finalEndTime = filters.endTime;

    if (finalStartTime && !finalEndTime) {
      const [hours, minutes] = finalStartTime.split(":").map(Number);
      let endHours = hours + 2;
      let endMinutes = minutes;

      // Handle hour rollover
      if (endHours >= 24) {
        endHours = endHours - 24;
      }

      finalEndTime = `${endHours.toString().padStart(2, "0")}:${endMinutes
        .toString()
        .padStart(2, "0")}`;
      if (finalStartTime.includes(":")) {
        finalEndTime += ":00";
      }
    }

    const venues = await prisma.venue.findMany({
      where: {
        ...(filters.venueName && {
          venueName: { contains: filters.venueName, mode: "insensitive" },
        }),
        ...(filters.locationType && { locationType: filters.locationType }),
        ...(filters.maxAttendees && {
          maxAttendees: { gte: filters.maxAttendees },
        }),

        // Check venue availability - no overlapping bookings
        venueDates: {
          none: {
            isSelected: true,
            AND: [
              { date: filters.date },
              {
                OR: [
                  // Case 1: Requested start time falls within an existing booking
                  {
                    AND: [
                      { startTime: { lte: finalStartTime } },
                      { endTime: { gt: finalStartTime } },
                    ],
                  },
                  // Case 2: Requested end time falls within an existing booking
                  {
                    AND: [
                      { startTime: { lt: finalEndTime } },
                      { endTime: { gte: finalEndTime } },
                    ],
                  },
                  // Case 3: Requested time completely contains an existing booking
                  {
                    AND: [
                      { startTime: { gte: finalStartTime } },
                      { endTime: { lte: finalEndTime } },
                    ],
                  },
                ],
              },
            ],
          },
        },
      },
      select: {
        id: true,
        venueName: true,
        locationType: true,
        maxAttendees: true,
      },
    });

    if (venues.length === 0) {
      throw new ErrorResponse("No venues available on this date and time", 400);
    }

    return venues;
  } catch (error: any) {
    console.error("Filter service error:", error);
    next(error);
    throw error;
  }
};

export const adminDashboardDataService = async (
  next: NextFunction
): Promise<AdminDashboardDataServiceResponse> => {
  try {
    const [totalEvent, activeVenues, pendingEvents] = await Promise.all([
      prisma.event.count(),
      prisma.venue.count(),
      prisma.event.count({ where: { isApproved: false } }),
    ]);

    return {
      totalEvent,
      activeVenues,
      pendingEvents,
    };
  } catch (error: any) {
    next(error);
    throw error;
  }
};
