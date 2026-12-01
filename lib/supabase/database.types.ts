export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      account_credentials: {
        Row: {
          access_token: string;
          account_id: string;
          expires_at: string | null;
          refresh_token: string | null;
        };
        ComputedFields: never;
        Insert: {
          access_token: string;
          account_id: string;
          expires_at?: string | null;
          refresh_token?: string | null;
        };
        Update: {
          access_token?: string;
          account_id?: string;
          expires_at?: string | null;
          refresh_token?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "account_credentials_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: true;
            referencedRelation: "social_accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      comments: {
        Row: {
          author: string;
          body: string;
          created_at: string;
          external_id: string;
          id: string;
          needs_reply: boolean;
          parent_id: string | null;
          post_id: string;
          replied_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          author: string;
          body: string;
          created_at: string;
          external_id: string;
          id?: string;
          needs_reply?: boolean;
          parent_id?: string | null;
          post_id: string;
          replied_at?: string | null;
        };
        Update: {
          author?: string;
          body?: string;
          created_at?: string;
          external_id?: string;
          id?: string;
          needs_reply?: boolean;
          parent_id?: string | null;
          post_id?: string;
          replied_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "comments_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "comments_post_id_parent_id_fkey";
            columns: ["post_id", "parent_id"];
            isOneToOne: false;
            referencedRelation: "comments";
            referencedColumns: ["post_id", "id"];
          },
        ];
      };
      conversations: {
        Row: {
          account_id: string;
          category: Database["public"]["Enums"]["inbox_category"] | null;
          created_at: string;
          external_id: string;
          id: string;
          kind: string;
          last_inbound_at: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          participant_external_id: string | null;
          participant_handle: string;
          participant_name: string | null;
          post_id: string | null;
          read_at: string | null;
          triage_confidence: number | null;
          triage_pending: boolean | null;
          triage_rank: number | null;
          triage_reason: string | null;
          triage_revision: number;
          triage_source: string | null;
          triaged_at: string | null;
          triaged_revision: number;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          category?: Database["public"]["Enums"]["inbox_category"] | null;
          created_at?: string;
          external_id: string;
          id?: string;
          kind?: string;
          last_inbound_at?: string | null;
          last_message_at?: string | null;
          last_message_preview?: string | null;
          participant_external_id?: string | null;
          participant_handle: string;
          participant_name?: string | null;
          post_id?: string | null;
          read_at?: string | null;
          triage_confidence?: number | null;
          triage_pending?: never;
          triage_rank?: never;
          triage_reason?: string | null;
          triage_revision?: number;
          triage_source?: string | null;
          triaged_at?: string | null;
          triaged_revision?: number;
        };
        Update: {
          account_id?: string;
          category?: Database["public"]["Enums"]["inbox_category"] | null;
          created_at?: string;
          external_id?: string;
          id?: string;
          kind?: string;
          last_inbound_at?: string | null;
          last_message_at?: string | null;
          last_message_preview?: string | null;
          participant_external_id?: string | null;
          participant_handle?: string;
          participant_name?: string | null;
          post_id?: string | null;
          read_at?: string | null;
          triage_confidence?: number | null;
          triage_pending?: never;
          triage_rank?: never;
          triage_reason?: string | null;
          triage_revision?: number;
          triage_source?: string | null;
          triaged_at?: string | null;
          triaged_revision?: number;
        };
        Relationships: [
          {
            foreignKeyName: "conversations_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "social_accounts";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "conversations_post_id_fkey";
            columns: ["post_id"];
            isOneToOne: false;
            referencedRelation: "posts";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          body: string;
          conversation_id: string;
          direction: string;
          external_id: string | null;
          id: string;
          is_unchanged_draft: boolean;
          is_unsent: boolean;
          sent_at: string;
          sent_by: string;
          source_updated_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          body: string;
          conversation_id: string;
          direction: string;
          external_id?: string | null;
          id?: string;
          is_unchanged_draft?: boolean;
          is_unsent?: boolean;
          sent_at?: string;
          sent_by: string;
          source_updated_at?: string | null;
        };
        Update: {
          body?: string;
          conversation_id?: string;
          direction?: string;
          external_id?: string | null;
          id?: string;
          is_unchanged_draft?: boolean;
          is_unsent?: boolean;
          sent_at?: string;
          sent_by?: string;
          source_updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
        ];
      };
      posts: {
        Row: {
          account_id: string;
          caption: string;
          comment_count: number;
          external_id: string;
          id: string;
          like_count: number;
          posted_at: string;
        };
        ComputedFields: never;
        Insert: {
          account_id: string;
          caption?: string;
          comment_count?: number;
          external_id: string;
          id?: string;
          like_count?: number;
          posted_at: string;
        };
        Update: {
          account_id?: string;
          caption?: string;
          comment_count?: number;
          external_id?: string;
          id?: string;
          like_count?: number;
          posted_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "posts_account_id_fkey";
            columns: ["account_id"];
            isOneToOne: false;
            referencedRelation: "social_accounts";
            referencedColumns: ["id"];
          },
        ];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          created_at: string;
          display_name: string | null;
          email: string | null;
          id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          avatar_url?: string | null;
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id: string;
          updated_at?: string;
        };
        Update: {
          avatar_url?: string | null;
          created_at?: string;
          display_name?: string | null;
          email?: string | null;
          id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      reply_drafts: {
        Row: {
          body: string | null;
          conversation_id: string;
          finished_at: string | null;
          requested_at: string;
          target_key: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string | null;
          conversation_id: string;
          finished_at?: string | null;
          requested_at?: string;
          target_key: string;
        };
        Update: {
          body?: string | null;
          conversation_id?: string;
          finished_at?: string | null;
          requested_at?: string;
          target_key?: string;
        };
        Relationships: [
          {
            foreignKeyName: "reply_drafts_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
        ];
      };
      social_accounts: {
        Row: {
          bio: string | null;
          created_at: string;
          display_name: string | null;
          external_id: string;
          followers: number;
          handle: string;
          id: string;
          last_synced_at: string | null;
          next_sync_at: string | null;
          owner_id: string;
          platform: string;
          sync_checked_at: string | null;
          sync_failures: number;
          sync_started_at: string | null;
          sync_status: string | null;
        };
        ComputedFields: never;
        Insert: {
          bio?: string | null;
          created_at?: string;
          display_name?: string | null;
          external_id: string;
          followers?: number;
          handle: string;
          id?: string;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          owner_id: string;
          platform: string;
          sync_checked_at?: string | null;
          sync_failures?: number;
          sync_started_at?: string | null;
          sync_status?: string | null;
        };
        Update: {
          bio?: string | null;
          created_at?: string;
          display_name?: string | null;
          external_id?: string;
          followers?: number;
          handle?: string;
          id?: string;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          owner_id?: string;
          platform?: string;
          sync_checked_at?: string | null;
          sync_failures?: number;
          sync_started_at?: string | null;
          sync_status?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      claim_account_syncs: {
        Args: { batch_size: number; lease_seconds?: number };
        Returns: {
          external_id: string;
          handle: string;
          id: string;
          platform: string;
          sync_failures: number;
        }[];
      };
      connect_facebook: {
        Args: {
          creator_id: string;
          credential: string;
          follower_count: number;
          page_handle: string;
          page_id: string;
          page_name: string;
        };
        Returns: string;
      };
      connect_instagram: {
        Args: {
          creator_id: string;
          credential: string;
          expiration: string;
          follower_count: number;
          instagram_handle: string;
          instagram_id: string;
          instagram_name: string;
        };
        Returns: string;
      };
      connect_tiktok: {
        Args: {
          creator_id: string;
          credential: string;
          expiration: string;
          follower_count: number;
          renewal: string;
          tiktok_handle: string;
          tiktok_id: string;
          tiktok_name: string;
        };
        Returns: string;
      };
      connect_youtube: {
        Args: {
          channel_handle: string;
          channel_id: string;
          channel_name: string;
          creator_id: string;
          credential: string;
          expiration: string;
          refresh_credential: string;
          subscriber_count: number;
        };
        Returns: string;
      };
      move_inbox_conversation: {
        Args: {
          target_category: Database["public"]["Enums"]["inbox_category"];
          target_conversation_id: string;
        };
        Returns: boolean;
      };
      owns_account: { Args: { target_account_id: string }; Returns: boolean };
      owns_conversation: {
        Args: { target_conversation_id: string };
        Returns: boolean;
      };
      recent_creator_style_replies: {
        Args: { target_account_id: string; target_kind: string };
        Returns: {
          body: string;
        }[];
      };
      store_youtube_comments: { Args: { comments: Json }; Returns: undefined };
    };
    Enums: {
      inbox_category: "sales_lead" | "follow_up" | "low_priority" | "spam";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<
  keyof Database,
  "public"
>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {
      inbox_category: ["sales_lead", "follow_up", "low_priority", "spam"],
    },
  },
} as const;
